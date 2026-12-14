import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tagNotes } from './tagging.js'
import { countFeatures } from './counting.js'
import { synthesise } from './synthesis.js'
import { taggingSystemPrompt } from './prompts.js'

const DEFAULT_CONTEXT = 8192

// rough token guess (about 3 characters per token) so we can size the context window.
// ollama quietly cuts the start of a prompt that is too long, which would drop the catalogue
export function estimateTokens(text) {
  return Math.ceil(String(text).length / 3)
}

export function contextSize(promptTokens, numPredict, minimum = DEFAULT_CONTEXT) {
  const needed = promptTokens + numPredict + 256
  return Math.max(minimum, Math.ceil(needed / 1024) * 1024)
}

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

// asks ollama about the model so the run log records exactly what was used
async function describeModel(client, model) {
  const info = await client.show(model)
  let digest = null
  try {
    const installed = await client.tags()
    digest = installed.models?.find((entry) => entry.name === model || entry.model === model)?.digest || null
  } catch {
    // the digest is nice to have, a run can go ahead without it
  }
  return {
    name: model,
    digest,
    details: info.details || null,
    capabilities: info.capabilities || [],
    modified_at: info.modified_at || null,
  }
}

function thinkSetting(modelInfo, wantThinking) {
  return modelInfo.capabilities.includes('thinking') ? Boolean(wantThinking) : undefined
}

export async function runPipeline(client, {
  catalogue,
  annotations,
  model,
  synthesisModel = model,
  outDir = 'model1/output',
  runDir,
  dataStatus,
  eventWindowSeconds = 20,
  think = false,
  numCtx,
  limit,
  log = console.log,
}) {
  const startedAt = new Date()
  const runPath = runDir || join(outDir, `${timestampId(startedAt)}_${safeName(model)}`)
  mkdirSync(runPath, { recursive: true })
  const tagsPath = join(runPath, 'tags.jsonl')

  const ollamaVersion = (await client.version()).version
  const modelInfo = await describeModel(client, model)
  const synthesisInfo = synthesisModel === model ? modelInfo : await describeModel(client, synthesisModel)

  const notes = limit ? annotations.notes.slice(0, limit) : annotations.notes
  if (!notes.length) throw new Error('No annotations to analyse (draft sessions are skipped unless --include-drafts is set)')

  // tagging context: the catalogue prompt plus the longest note
  const taggingPredict = 1024
  const longestNote = Math.max(...notes.map((note) => note.text.length))
  const taggingCtx = numCtx || contextSize(estimateTokens(taggingSystemPrompt(catalogue)) + estimateTokens('x'.repeat(longestNote)) + 50, taggingPredict)
  const taggingOptions = { temperature: 0, seed: 42, num_ctx: taggingCtx, num_predict: taggingPredict }

  // resume: notes already tagged in this run folder are not sent again, failed ones are retried
  const done = new Map(readTagFile(tagsPath).filter((result) => !result.error).map((result) => [result.note_id, result]))
  if (done.size) log(`Resuming: ${done.size} note(s) already tagged in ${runPath}`)

  log(`Ollama ${ollamaVersion}, model ${model} (${modelInfo.details?.parameter_size || '?'} ${modelInfo.details?.quantization_level || ''}), context ${taggingCtx}`)
  log(`Tagging ${notes.length} note(s) against ${catalogue.features.length} features...`)
  const tagStart = Date.now()
  const { results, system: taggingSystem, schema: taggingSchemaUsed } = await tagNotes(client, {
    model,
    catalogue,
    notes,
    options: taggingOptions,
    think: thinkSetting(modelInfo, think),
    done,
    onResult: (result, index, total) => {
      appendFileSync(tagsPath, `${JSON.stringify(result)}\n`)
      const seconds = (result.attempts.reduce((sum, attempt) => sum + attempt.duration_ms, 0) / 1000).toFixed(1)
      const found = result.error
        ? `ERROR ${result.error}`
        : [...result.features.map((tag) => `${tag.feature_id}${tag.evidence_verified ? '' : '?'}`), result.new_behaviour ? 'NEW' : ''].filter(Boolean).join(' ') || (result.relevant ? '(none)' : '(not relevant)')
      log(`  [${index + 1}/${total}] ${result.recording_id} @${Math.round(result.timestamp_seconds)}s -> ${found} (${seconds}s)`)
    },
  })
  const taggingSeconds = (Date.now() - tagStart) / 1000

  log('Counting features...')
  const counted = countFeatures(results, catalogue, { eventWindowSeconds })
  writeFileSync(join(runPath, 'feature_counts.json'), `${JSON.stringify(counted, null, 2)}\n`)

  log(`Writing the signal catalogue with ${synthesisModel} from ${counted.items.length} item(s)...`)
  const synthesisPredict = 4096
  const synthesisCtx = numCtx || contextSize(estimateTokens(JSON.stringify(counted.items)) + 2000, synthesisPredict)
  const synthesisOptions = { temperature: 0, seed: 42, num_ctx: synthesisCtx, num_predict: synthesisPredict }
  const synthStart = Date.now()
  const provenance = {
    generated_by: 'ARTiculate Model 1 (model1/cli.js)',
    run_id: runPath.split(/[\\/]/).pop(),
    generated_at: new Date().toISOString(),
    tagging_model: model,
    synthesis_model: synthesisModel,
    catalogue_sha256: catalogue.file?.sha256 || catalogue.source?.sha256 || null,
    annotations_sha256: annotations.source.sha256,
    notes_analysed: results.length,
    facilitators: new Set(results.map((result) => result.facilitator_id)).size,
    recordings: new Set(results.map((result) => result.recording_id)).size,
  }
  const synthesis = await synthesise(client, {
    model: synthesisModel,
    catalogue,
    items: counted.items,
    options: synthesisOptions,
    think: thinkSetting(synthesisInfo, think),
    meta: { dataStatus, synthesisModel, provenance },
    progress: log,
  })
  const synthesisSeconds = (Date.now() - synthStart) / 1000

  const outputPath = join(runPath, 'signal_catalogue.json')
  writeFileSync(outputPath, `${JSON.stringify(synthesis.catalogue, null, 2)}\n`)

  // everything needed to reproduce or audit the run
  const runLog = {
    run_id: provenance.run_id,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    ollama: { host: client.host, version: ollamaVersion },
    models: { tagging: modelInfo, synthesis: synthesisInfo },
    options: { tagging: taggingOptions, synthesis: synthesisOptions, think, event_window_seconds: eventWindowSeconds },
    inputs: {
      catalogue: { file: catalogue.file?.path || catalogue.source?.file, sha256: provenance.catalogue_sha256, features: catalogue.features.length },
      annotations: { file: annotations.source.file, sha256: annotations.source.sha256, notes: results.length, skipped: annotations.skipped },
    },
    // per note is only known for notes tagged in this run, a fully resumed run has none
    timing_seconds: { tagging: taggingSeconds, synthesis: synthesisSeconds, per_note: results.length > done.size ? taggingSeconds / (results.length - done.size) : null },
    totals: counted.totals,
    warnings: synthesis.warnings,
    prompts: { tagging_system: taggingSystem, tagging_schema: taggingSchemaUsed },
    synthesis_calls: synthesis.log,
  }
  writeFileSync(join(runPath, 'run_log.json'), `${JSON.stringify(runLog, null, 2)}\n`)

  return { runPath, outputPath, catalogue: synthesis.catalogue, counted, warnings: synthesis.warnings, timing: runLog.timing_seconds }
}
