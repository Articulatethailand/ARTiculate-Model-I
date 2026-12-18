// saved signal discovery runs, kept in this browser so results survive a reload
// and an interrupted run can carry on where it stopped
import { selectedIdsFor } from '../../model1/src/selection.js'

const INDEX_KEY = 'signal-discovery-runs'
const RUN_PREFIX = 'signal-discovery-run-'
const MAX_RUNS = 10

function readJson(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key) || 'null') ?? fallback
  } catch {
    return fallback
  }
}

export function newRunId(date = new Date()) {
  return `${date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${Math.random().toString(36).slice(2, 6)}`
}

// a run has a tagging model and a signal-writing model. they are usually the same, so the name shows once
export function modelLabel({ tagging_model: tagging, synthesis_model: synthesis }) {
  if (!synthesis || synthesis === tagging) return tagging
  return `${tagging} (tagging) + ${synthesis} (signals)`
}

export function summariseRun(run) {
  return {
    id: run.id,
    source: run.source,
    label: run.label,
    status: run.status,
    created_at: run.created_at,
    updated_at: run.updated_at,
    note_count: run.note_ids?.length || run.output?.provenance?.notes_analysed || 0,
    tagged_count: Object.keys(run.tags || {}).length,
    signal_count: run.output ? run.output.categories.reduce((sum, category) => sum + category.signals.length, 0) : 0,
    selected_count: run.output ? selectedIdsFor(run.output, run.excluded_signal_ids).length : 0,
    model: run.config?.model || run.output?.provenance?.tagging_model || '',
  }
}

export function listRuns(storage = window.localStorage) {
  const index = readJson(storage, INDEX_KEY, [])
  return Array.isArray(index) ? index : []
}

export function readRun(id, storage = window.localStorage) {
  return readJson(storage, RUN_PREFIX + id, null)
}

// the full run log holds every prompt and reply, which is large. if the browser runs out of
// room we keep a smaller log rather than losing the run
function slimLog(runLog) {
  if (!runLog) return runLog
  const { prompts, synthesis_calls: calls, ...rest } = runLog
  return { ...rest, trimmed: 'Prompts and raw replies were not kept because browser storage was full.' }
}

export function saveRun(run, storage = window.localStorage) {
  const write = (value) => storage.setItem(RUN_PREFIX + run.id, JSON.stringify(value))
  try {
    write(run)
  } catch {
    try {
      write({ ...run, runLog: slimLog(run.runLog) })
    } catch {
      throw new Error('Browser storage is full. Delete some saved runs, then try again.')
    }
  }

  // Keep confirmed versions; limit only the other recent runs.
  const index = [summariseRun(run), ...listRuns(storage).filter((entry) => entry.id !== run.id)]
  index.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  let unconfirmed = 0
  const kept = []
  for (const entry of index) {
    const saved = entry.id === run.id ? run : readRun(entry.id, storage)
    if (saved?.selection_confirmation || unconfirmed++ < MAX_RUNS) kept.push(entry)
    else storage.removeItem(RUN_PREFIX + entry.id)
  }
  storage.setItem(INDEX_KEY, JSON.stringify(kept))
}

export function deleteRun(id, storage = window.localStorage) {
  storage.removeItem(RUN_PREFIX + id)
  storage.setItem(INDEX_KEY, JSON.stringify(listRuns(storage).filter((entry) => entry.id !== id)))
}
