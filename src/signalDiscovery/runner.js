// Locally, the dev server owns the run and this module reconnects the browser to its progress.
// On a hosted deployment, this tab runs the steps itself and sends each AI call to the relay.
import { readRun, saveRun } from './runStore.js'
import { beginRun, executeRun } from '../../model1/src/jobRun.js'
import { isHosted } from './mode.js'
import { signalClient } from './signalClient.js'

const BASE = '/api/signal-discovery/jobs'
let state = { runId: null, stage: 'idle', message: '', done: 0, total: 0, lastTag: null }
let activeId = null
let timer = null
let pending = false
let hostedRun = null
const listeners = new Set()

function emit(patch) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener(state))
}

async function request(path = '', options = {}) {
  const response = await fetch(`${BASE}${path}`, options)
  let data
  try { data = await response.json() } catch { throw new Error('The background run service is unavailable.') }
  if (!response.ok) throw new Error(data.error || 'The background run service is unavailable.')
  return data
}

function saveSnapshot(run) {
  const local = readRun(run.id)
  // Browser-owned selections, locks and review decisions must survive polling.
  saveRun({ ...run, ...(local?.excluded_signal_ids ? { excluded_signal_ids: local.excluded_signal_ids } : {}), ...(local?.reviewed_note_ids ? { reviewed_note_ids: local.reviewed_note_ids } : {}), ...(local?.review_edits ? { review_edits: local.review_edits } : {}), ...(local && Object.hasOwn(local, 'signal_edits') ? { signal_edits: local.signal_edits } : {}), ...(local && Object.hasOwn(local, 'rubric_publication') ? { rubric_publication: local.rubric_publication } : {}), ...(local && Object.hasOwn(local, 'selection_confirmation') ? { selection_confirmation: local.selection_confirmation } : {}) })
}

export async function syncRuns() {
  if (pending || isHosted()) return
  pending = true
  try {
    const { jobs } = await request()
    for (const { run } of [...jobs].reverse()) saveSnapshot(run)
    const current = jobs.find(({ run }) => run.status === 'running')
    const previous = activeId
    activeId = current?.run.id || null
    if (current) emit(current.progress)
    else if (previous) {
      const finished = jobs.find(({ run }) => run.id === previous)
      emit(finished?.progress || { runId: null, stage: 'idle', message: '' })
    } else emit({ runId: null, stage: 'idle', message: '' })
  } finally { pending = false }
}

function poll() {
  syncRuns().catch(() => {
    // A disconnected browser must not stop the job; the next poll reconnects.
    emit({ message: 'Reconnecting to the local server...' })
  })
}

export function subscribe(listener) {
  listeners.add(listener)
  listener(state)
  if (!timer && !isHosted()) { poll(); timer = setInterval(poll, 2000) }
  return () => { listeners.delete(listener); if (!listeners.size && timer) { clearInterval(timer); timer = null } }
}

export function activeRunId() { return activeId }

export async function stopRun() {
  if (!activeId) return
  if (isHosted()) { if (hostedRun?.id === activeId) hostedRun.controller.abort(); return }
  try { await request(`/${encodeURIComponent(activeId)}/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); poll() }
  catch (error) { emit({ message: error.message }) }
}

export async function deleteServerRun(id) {
  if (isHosted()) return
  await request(`/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
}

// Closing the tab pauses a hosted run; tagged notes are kept so it can be resumed.
function warnBeforeLeaving(event) { event.preventDefault(); event.returnValue = '' }

export function startHostedRun({ run, notes, catalogue }, { client = signalClient(), save = saveSnapshot, target = globalThis.window } = {}) {
  if (hostedRun) throw new Error('A run is already in progress.')
  if (run.status === 'done') throw new Error('This run has already finished.')
  // Keep the original input with the run so it can be resumed after the tab closes.
  run.file_notes ||= notes
  const job = { run, notes, catalogue, progress: beginRun(run, notes) }
  const controller = new AbortController()
  hostedRun = { id: run.id, controller }
  activeId = run.id
  const persist = () => { save(run); emit(job.progress) }
  persist()
  target?.addEventListener?.('beforeunload', warnBeforeLeaving)
  const finished = executeRun(job, client, { signal: controller.signal, persist }).catch((error) => {
    job.progress = { ...job.progress, message: `Could not save this run in the browser: ${error.message}` }
  }).finally(() => {
    target?.removeEventListener?.('beforeunload', warnBeforeLeaving)
    hostedRun = null
    activeId = null
    emit(job.progress)
  })
  return { run, finished }
}

export async function startRun({ run, notes, catalogue }) {
  if (isHosted()) {
    try { return startHostedRun({ run, notes, catalogue }).run } catch (error) {
      emit({ runId: run.id, stage: 'failed', message: error.message })
      return run
    }
  }
  try {
    const result = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ run, notes, catalogue }) })
    activeId = result.run.id
    saveSnapshot(result.run)
    emit(result.progress)
    poll()
    return result.run
  } catch (error) {
    run.status = 'failed'; run.error = error.message; run.updated_at = new Date().toISOString()
    saveRun(run)
    emit({ runId: run.id, stage: 'failed', message: error.message })
    return run
  }
}
