// Locally, the dev server owns the run and this module reconnects the browser to its progress.
// On a hosted deployment, this tab runs the steps itself and sends each AI call to the relay.
import * as previewRuns from './runStore.js'
import { beginRun, executeRun } from '../../model1/src/jobRun.js'
import { isHosted } from './mode.js'

const BASE = '/api/signal-discovery/jobs'
async function request(path = '', options = {}) {
  const response = await fetch(`${BASE}${path}`, options)
  let data
  try { data = await response.json() } catch { throw new Error('The background run service is unavailable.') }
  if (!response.ok) throw new Error(data.error || 'The background run service is unavailable.')
  return data
}

// The runner belongs to an AppShell session and survives page navigation.
export function createRunner(store = previewRuns, signalClient) {
  const { readRun, saveRun } = store
  let state = { runId: null, stage: 'idle', message: '', done: 0, total: 0, lastTag: null }
  let activeId = null
  let timer = null
  let pending = false
  let hostedRun = null
  let disposed = false
  const listeners = new Set()

  function emit(patch) {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener(state))
  }

  function saveSnapshot(run) {
    if (store.owner && isHosted()) { saveRun(run); return }
    const local = readRun(run.id)
    if (store.owner && local && local.updated_at === run.updated_at && local.status === run.status &&
        Object.keys(local.tags || {}).length === Object.keys(run.tags || {}).length) return
    // Researcher selections, locks and review decisions must survive polling.
    const snapshot = { ...run }
    for (const field of ['excluded_signal_ids', 'reviewed_note_ids', 'review_edits', 'signal_edits', 'rubric_publication', 'selection_confirmation']) {
      if (local && Object.hasOwn(local, field)) snapshot[field] = local[field]
    }
    saveRun(snapshot)
  }

  async function syncRuns() {
    if (pending || isHosted()) return
    pending = true
    try {
      const result = await request()
      // Never upload a different account's local job, a deleted run or a preview.
      const jobs = result.jobs.filter(({ run }) => store.owner
        ? run.cloud_owner_id === store.owner && store.listRuns().some(item => item.id === run.id && item.status === 'running')
        : !run.cloud_owner_id)
      if (store.owner) for (const { run } of jobs) await store.open(run.id)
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

  function subscribe(listener) {
    listeners.add(listener)
    listener(state)
    if (!timer && !isHosted()) { poll(); timer = setInterval(poll, 2000) }
    return () => { listeners.delete(listener); if (!listeners.size && timer) { clearInterval(timer); timer = null } }
  }

  function activeRunId() { return activeId }

  async function stopRun() {
    if (!activeId) return
    if (isHosted()) { if (hostedRun?.id === activeId) hostedRun.controller.abort(); return }
    try { await request(`/${encodeURIComponent(activeId)}/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); poll() }
    catch (error) { emit({ message: error.message }) }
  }

  async function deleteServerRun(id) {
    if (isHosted()) return
    await request(`/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
  }

  // Closing the tab pauses a hosted run; tagged notes are kept so it can be resumed.
  function warnBeforeLeaving(event) { event.preventDefault(); event.returnValue = '' }

  function startHostedRun({ run, notes, catalogue }, { client = signalClient(), save = saveSnapshot, target = globalThis.window } = {}) {
    if (hostedRun) throw new Error('A run is already in progress.')
    if (run.status === 'done') throw new Error('This run has already finished.')
    // Keep the original input with the run so it can be resumed after the tab closes.
    run.file_notes ||= notes
    const job = { run, notes, catalogue, progress: beginRun(run, notes) }
    const controller = new AbortController()
    hostedRun = { id: run.id, controller }
    activeId = run.id
    let previousStage, previousCount
    const persist = () => {
      // Progress text alone does not warrant uploading the entire run again.
      if (!store.owner || run.status !== 'running' || run.stage !== previousStage ||
          job.progress.done !== previousCount) save(run)
      previousStage = run.stage
      previousCount = job.progress.done
      emit(job.progress)
    }
    persist()
    target?.addEventListener?.('beforeunload', warnBeforeLeaving)
    const finished = executeRun(job, client, { signal: controller.signal, persist }).then(() => store.flush?.(run.id)).catch((error) => {
      job.progress = { ...job.progress, message: `Could not save this run: ${error.message}` }
    }).finally(() => {
      target?.removeEventListener?.('beforeunload', warnBeforeLeaving)
      hostedRun = null
      activeId = null
      emit(job.progress)
    })
    return { run, finished }
  }

  async function startRun({ run, notes, catalogue }) {
    if (hostedRun || activeId) throw new Error('A run is already in progress.')
    if (run.status === 'done') throw new Error('This run has already finished.')
    if (store.owner) {
      run.file_notes ||= notes
      run.status = 'running'
      run.updated_at = new Date().toISOString()
      store.saveRun(run)
      await store.flush(run.id)
      if (disposed) return run
    }
    if (isHosted()) {
      try { return startHostedRun({ run, notes, catalogue }).run } catch (error) {
        emit({ runId: run.id, stage: 'failed', message: error.message })
        return run
      }
    }
    if (store.owner) run.cloud_owner_id = store.owner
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

  return { subscribe, startRun, stopRun, activeRunId, deleteServerRun, dispose: () => { disposed = true; hostedRun?.controller.abort() } }
}
