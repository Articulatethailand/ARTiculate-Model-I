// runs the whole of model 1 without touching files, so the command line tool and the app share it:
// tag every note, count the features, group them and write the signal catalogue
import { tagNotes } from './tagging.js'
import { countFeatures } from './counting.js'
import { synthesise } from './synthesis.js'
import { taggingSystemPrompt } from './prompts.js'
import { attachReview, findReviewItems, summariseReview } from './review.js'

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

// asks ollama about the model so the run log records exactly what was used
export async function describeModel(client, model) {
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

// done: notes already tagged in an earlier attempt at this run, they are not sent again.
// onTagged is called after every newly tagged note so the caller can save progress.
// checkModel reads every note a second time (leave it out to skip), doneChecks and onChecked work like done and onTagged.
// progress(message, stage) reports what is happening, stage is tagging, checking, counting, grouping, writing or done
export async function runModel1(client, {
  catalogue,
  notes,
  model,
  synthesisModel = model,
  runId,
  generatedBy,
  dataStatus,
  inputs = {},
  eventWindowSeconds = 20,
  think = false,
  numCtx,
  done = new Map(),
  onTagged,
  checkModel,
  doneChecks = new Map(),
  onChecked,
  onCounted,
  progress = () => {},
  signal,
}) {
  if (!notes.length) throw new Error('There are no annotations to analyse.')
  const startedAt = new Date()

  const ollamaVersion = (await client.version()).version
  const modelInfo = await describeModel(client, model)
  const synthesisInfo = synthesisModel === model ? modelInfo : await describeModel(client, synthesisModel)
  const checkInfo = !checkModel ? null : checkModel === synthesisModel ? synthesisInfo : checkModel === model ? modelInfo : await describeModel(client, checkModel)

  // tagging context: the catalogue prompt plus the longest note.
  // a normal reply is under 200 tokens, so a runaway reply is cut off early and retried
  const taggingPredict = 600
  const longestNote = Math.max(...notes.map((note) => note.text.length))
  const taggingCtx = numCtx || contextSize(estimateTokens(taggingSystemPrompt(catalogue)) + estimateTokens('x'.repeat(longestNote)) + 50, taggingPredict)
  const taggingOptions = { temperature: 0, seed: 42, num_ctx: taggingCtx, num_predict: taggingPredict }

  if (done.size) progress(`Resuming: ${done.size} note(s) already tagged`, 'tagging')
  progress(`Ollama ${ollamaVersion}, model ${model} (${modelInfo.details?.parameter_size || '?'} ${modelInfo.details?.quantization_level || ''}), context ${taggingCtx}`, 'tagging')
  progress(`Tagging ${notes.length} note(s) against ${catalogue.features.length} features...`, 'tagging')
  const tagStart = Date.now()
  const { results, system: taggingSystem, schema: taggingSchemaUsed } = await tagNotes(client, {
    model,
    catalogue,
    notes,
    options: taggingOptions,
    think: thinkSetting(modelInfo, think),
    done,
    signal,
    onResult: onTagged,
  })
  const taggingSeconds = (Date.now() - tagStart) / 1000

  // second opinion: another model reads every note on its own, differences are flagged for review
  let checks = {}
  let checkSeconds = 0
  if (checkModel) {
    progress(`Double-checking ${notes.length} note(s) with ${checkModel}...`, 'checking')
    const checkStart = Date.now()
    const second = await tagNotes(client, {
      model: checkModel,
      catalogue,
      notes,
      options: taggingOptions,
      think: thinkSetting(checkInfo, think),
      done: doneChecks,
      signal,
      onResult: onChecked,
    })
    checks = Object.fromEntries(second.results.map((result) => [result.note_id, result]))
    checkSeconds = (Date.now() - checkStart) / 1000
  }
  const features = new Map(catalogue.features.map((feature) => [feature.id, feature]))
  const reviewItems = findReviewItems(results, checks, features)
  const reviewSummary = summariseReview(reviewItems, results.length, Boolean(checkModel))

  progress('Counting features...', 'counting')
  const counted = countFeatures(results, catalogue, { eventWindowSeconds })
  onCounted?.(counted)

  progress(`Writing the signal catalogue with ${synthesisModel} from ${counted.items.length} item(s)...`, 'grouping')
  const synthesisPredict = 4096
  const synthesisCtx = numCtx || contextSize(estimateTokens(JSON.stringify(counted.items)) + 2000, synthesisPredict)
  const synthesisOptions = { temperature: 0, seed: 42, num_ctx: synthesisCtx, num_predict: synthesisPredict }
  const synthStart = Date.now()
  const provenance = {
    generated_by: generatedBy,
    run_id: runId,
    generated_at: new Date().toISOString(),
    tagging_model: model,
    synthesis_model: synthesisModel,
    check_model: checkModel || null,
    catalogue_sha256: inputs.catalogue?.sha256 || null,
    annotations_sha256: inputs.annotations?.sha256 || null,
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
    progress: (message) => progress(message, message.includes('grouping') ? 'grouping' : 'writing'),
    signal,
  })
  const synthesisSeconds = (Date.now() - synthStart) / 1000
  const reviewed = attachReview(synthesis.catalogue, reviewItems, reviewSummary)
  progress('Done', 'done')

  // everything needed to reproduce or audit the run
  const runLog = {
    run_id: runId,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    ollama: { host: client.host, version: ollamaVersion },
    models: { tagging: modelInfo, synthesis: synthesisInfo, check: checkInfo },
    options: { tagging: taggingOptions, synthesis: synthesisOptions, think, event_window_seconds: eventWindowSeconds },
    inputs: {
      catalogue: { ...inputs.catalogue, features: catalogue.features.length },
      annotations: { ...inputs.annotations, notes: results.length },
    },
    // per note is only known for notes tagged in this run, a fully resumed run has none
    timing_seconds: { tagging: taggingSeconds, checking: checkSeconds, synthesis: synthesisSeconds, per_note: results.length > done.size ? taggingSeconds / (results.length - done.size) : null },
    totals: counted.totals,
    review: reviewSummary,
    warnings: synthesis.warnings,
    prompts: { tagging_system: taggingSystem, tagging_schema: taggingSchemaUsed },
    synthesis_calls: synthesis.log,
  }

  return { results, checks, reviewItems, counted, catalogue: reviewed, warnings: synthesis.warnings, runLog }
}
