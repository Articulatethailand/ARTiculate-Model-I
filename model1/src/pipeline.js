// the command line run: model 1 core plus a run folder for its files
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runModel1 } from './core.js'

export { contextSize, estimateTokens } from './core.js'

function timestampId(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
}

export function safeName(value) {
  return String(value).replace(/[^a-z0-9._-]+/gi, '_')
}

// reads tags.jsonl, keeping only the latest line for each note (a resumed run can add a second line)
export function readTagFile(path) {
  if (!existsSync(path)) return []
  const latest = new Map()
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const result = JSON.parse(line)
    latest.set(result.note_id, result)
  }
  return [...latest.values()]
}

function describeTag(result) {
  if (result.error) return `ERROR ${result.error}`
  const found = [...result.features.map((tag) => `${tag.feature_id}${tag.evidence_verified ? '' : '?'}`), result.new_behaviour ? 'NEW' : '']
  return found.filter(Boolean).join(' ') || (result.relevant ? '(none)' : '(not relevant)')
}

export async function runPipeline(client, {
  catalogue,
  annotations,
  model,
  synthesisModel = model,
  checkModel,
  outDir = 'model1/output',
  runDir,
  dataStatus,
  eventWindowSeconds = 20,
  think = false,
  numCtx,
  limit,
  log = console.log,
}) {
  const runPath = runDir || join(outDir, `${timestampId()}_${safeName(model)}`)
  mkdirSync(runPath, { recursive: true })
  const identityPath = join(runPath, 'model_identity.json')
  const identity = { provider: client.provider || 'Ollama', model, synthesisModel, checkModel: checkModel || null }
  if (existsSync(identityPath)) {
    if (JSON.stringify(JSON.parse(readFileSync(identityPath, 'utf8'))) !== JSON.stringify(identity)) throw new Error('This run used a different provider or model. Start a new run instead of resuming it.')
  } else {
    if (existsSync(join(runPath, 'tags.jsonl')) || existsSync(join(runPath, 'second_opinion.jsonl'))) throw new Error('This older run cannot be resumed with a different provider. Start a new run.')
    writeFileSync(identityPath, JSON.stringify(identity))
  }
  const tagsPath = join(runPath, 'tags.jsonl')
  const checksPath = join(runPath, 'second_opinion.jsonl')
  const notes = limit ? annotations.notes.slice(0, limit) : annotations.notes
  if (!notes.length) throw new Error('No annotations to analyse (draft sessions are skipped unless --include-drafts is set)')

  // resume: notes already tagged in this run folder are not sent again, failed ones are retried
  const done = new Map(readTagFile(tagsPath).filter((result) => !result.error).map((result) => [result.note_id, result]))
  const doneChecks = new Map(readTagFile(checksPath).filter((result) => !result.error).map((result) => [result.note_id, result]))
  if (done.size || doneChecks.size) log(`Resuming from ${runPath}`)

  const result = await runModel1(client, {
    catalogue,
    notes,
    model,
    synthesisModel,
    runId: runPath.split(/[\\/]/).pop(),
    generatedBy: 'ARTiculate Model 1 (model1/cli.js)',
    dataStatus,
    inputs: {
      catalogue: { file: catalogue.file?.path || catalogue.source?.file, sha256: catalogue.file?.sha256 || catalogue.source?.sha256 || null },
      annotations: { file: annotations.source.file, sha256: annotations.source.sha256, skipped: annotations.skipped },
    },
    eventWindowSeconds,
    think,
    numCtx,
    done,
    onTagged: (tag, index, total) => {
      appendFileSync(tagsPath, `${JSON.stringify(tag)}\n`)
      const seconds = (tag.attempts.reduce((sum, attempt) => sum + attempt.duration_ms, 0) / 1000).toFixed(1)
      log(`  [${index + 1}/${total}] ${tag.recording_id} @${Math.round(tag.timestamp_seconds)}s -> ${describeTag(tag)} (${seconds}s)`)
    },
    checkModel,
    doneChecks,
    onChecked: (tag, index, total) => {
      appendFileSync(checksPath, `${JSON.stringify(tag)}\n`)
      log(`  check [${index + 1}/${total}] ${tag.recording_id} @${Math.round(tag.timestamp_seconds)}s -> ${describeTag(tag)}`)
    },
    onCounted: (counted) => writeFileSync(join(runPath, 'feature_counts.json'), `${JSON.stringify(counted, null, 2)}\n`),
    progress: (message, stage) => { if (stage !== 'done') log(message) },
  })

  const outputPath = join(runPath, 'signal_catalogue.json')
  writeFileSync(outputPath, `${JSON.stringify(result.catalogue, null, 2)}\n`)
  writeFileSync(join(runPath, 'run_log.json'), `${JSON.stringify(result.runLog, null, 2)}\n`)
  writeFileSync(join(runPath, 'review.json'), `${JSON.stringify({ summary: result.catalogue.review_summary, notes: result.reviewItems }, null, 2)}\n`)

  return { runPath, outputPath, catalogue: result.catalogue, review: result.reviewItems, counted: result.counted, warnings: result.warnings, timing: result.runLog.timing_seconds }
}
