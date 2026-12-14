// runs model 1 from the browser against ollama on this computer.
// it lives outside the react page so a run keeps going while the researcher moves between pages
import { createOllamaClient } from '../../model1/src/ollama.js'
import { runModel1 } from '../../model1/src/core.js'
import { saveRun } from './runStore.js'

let controller = null
let state = { runId: null, stage: 'idle', message: '', done: 0, total: 0, lastTag: null }
const listeners = new Set()

function emit(patch) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener(state))
}

export function subscribe(listener) {
  listeners.add(listener)
  listener(state)
  return () => listeners.delete(listener)
}

export function activeRunId() {
  return controller ? state.runId : null
}

export function stopRun() {
  controller?.abort()
}

// note text is not stored with the tags because the app already holds it
function withoutText(tag) {
  const { text, ...rest } = tag
  return rest
}

// client can be passed in by tests, normally it talks to ollama at ollamaHost
export async function startRun({ run, notes, catalogue, ollamaHost, storage = window.localStorage, client = createOllamaClient({ host: ollamaHost }) }) {
  if (controller) throw new Error('A run is already in progress.')
  controller = new AbortController()

  // notes tagged in an earlier attempt are reused, their text comes from the current notes
  const notesById = new Map(notes.map((note) => [note.note_id, note]))
  const reuse = (saved) => new Map(Object.values(saved || {})
    .filter((tag) => !tag.error && notesById.has(tag.note_id))
    .map((tag) => [tag.note_id, { ...tag, text: notesById.get(tag.note_id).text }]))
  const done = reuse(run.tags)
  const doneChecks = reuse(run.checks)

  run.tags = run.tags || {}
  run.checks = run.checks || {}
  run.status = 'running'
  run.error = null
  run.updated_at = new Date().toISOString()
  saveRun(run, storage)
  emit({ runId: run.id, stage: 'tagging', message: 'Connecting to Ollama...', done: done.size, total: notes.length, lastTag: null })

  try {
    const result = await runModel1(client, {
      catalogue,
      notes,
      model: run.config.model,
      synthesisModel: run.config.synthesisModel,
      runId: run.id,
      generatedBy: 'ARTiculate Signal Discovery (Model 1 in the app)',
      dataStatus: run.config.dataStatus,
      inputs: { catalogue: run.config.catalogue, annotations: run.config.annotations },
      done,
      signal: controller.signal,
      onTagged: (tag, index, total) => {
        run.tags[tag.note_id] = withoutText(tag)
        run.updated_at = new Date().toISOString()
        saveRun(run, storage)
        emit({ done: index + 1, total, lastTag: tag })
      },
      checkModel: run.config.checkModel,
      doneChecks,
      onChecked: (tag, index, total) => {
        run.checks[tag.note_id] = withoutText(tag)
        run.updated_at = new Date().toISOString()
        saveRun(run, storage)
        emit({ done: index + 1, total, lastTag: tag })
      },
      progress: (message, stage) => {
        run.stage = stage
        // the second pass counts notes again from the start
        emit({ stage, message: message.trim(), ...(stage === 'checking' ? { done: doneChecks.size, lastTag: null } : {}) })
      },
    })
    run.output = result.catalogue
    run.review = result.reviewItems
    run.runLog = result.runLog
    run.totals = result.counted.totals
    run.status = 'done'
  } catch (error) {
    run.status = error.name === 'AbortError' ? 'stopped' : 'failed'
    run.error = error.name === 'AbortError' ? null : error.message
  } finally {
    controller = null
    run.updated_at = new Date().toISOString()
    saveRun(run, storage)
    emit({ stage: run.status, message: run.error || '' })
  }
  return run
}
