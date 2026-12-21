import { fetchAllRows } from '../lib/fetchAllRows.js'
import { summariseRun } from './runStore.js'

const TABLE = 'signal_discovery_runs'
const EXAMPLE = 'example-preferences'
const conflict = () => new Error('This run changed on another device or was deleted. Download any unsaved work before reloading.')

function unwrap({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

// The cache is in memory only. Keep the summary list small and fetch full
// checkpoints (including original notes and model replies) only when opened.
export function createCloudRuns(client, owner) {
  if (!client || !owner) throw new Error('Sign in to save Signal Discovery runs.')
  const table = () => client.from(TABLE)
  const owned = query => query.eq('owner_id', owner)
  const rows = new Map()
  const listeners = new Set()
  const notify = () => listeners.forEach(fn => fn())
  let ready = false
  let loading = null
  let loadError = ''

  function listRuns() {
    return [...rows.values()].filter(row => row.id !== EXAMPLE).map(row => row.summary)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  }

  async function open(id) {
    const row = rows.get(id)
    if (!row) throw conflict()
    if (row.payload) return
    const result = unwrap(await owned(table().select('payload,revision')).eq('id', id).maybeSingle())
    if (!result) throw conflict()
    if (!row.payload) Object.assign(row, result, { summary: summariseRun(result.payload) })
  }

  async function initialise() {
    const index = await fetchAllRows(() => owned(table().select('id,revision,summary')).order('id'))
    rows.clear()
    for (const row of index) rows.set(row.id, row)
    if (rows.has(EXAMPLE)) await open(EXAMPLE)
    const first = listRuns()[0]
    if (first) await open(first.id)
    ready = true
  }

  function load() {
    if (ready) return Promise.resolve()
    if (!loading) {
      loadError = ''
      loading = initialise().catch(error => { loadError = error.message })
        .finally(() => { loading = null; notify() })
      notify()
    }
    return loading
  }

  // A fresh revision per write prevents another tab's stale copy from
  // overwriting a newer review or resurrecting a deleted run.
  async function write(row, snapshot) {
    const { payload, summary, revision } = snapshot
    const result = row.revision
      ? await owned(table().update(snapshot)).eq('id', row.id).eq('revision', row.revision).select('revision').maybeSingle()
      : await table().insert({ owner_id: owner, id: row.id, revision, payload, summary }).select('revision').maybeSingle()
    if (result.error?.code === '23505' || (!result.error && !result.data)) {
      // A previous request might have committed before its response was lost.
      const remote = unwrap(await owned(table().select('revision')).eq('id', row.id).maybeSingle())
      if (remote?.revision !== revision) throw conflict()
    } else if (unwrap(result)?.revision !== revision) throw conflict()
    row.revision = revision
  }

  // One writer per run. While a save is in flight coalesce progress events,
  // but retain a failed write's revision for an idempotent retry.
  function drain(row) {
    if (row.writing || row.error) { notify(); return }
    row.writing = (async () => {
      while (row.attempt || row.dirty) {
        if (!row.attempt) {
          row.dirty = false
          row.attempt = { revision: crypto.randomUUID(), summary: row.summary, payload: row.payload }
        }
        await write(row, row.attempt)
        row.attempt = null
      }
    })().catch(error => { row.error = error.message })
      .finally(() => {
        row.writing = null
        // An edit can arrive between the last loop check and this cleanup.
        if (row.dirty && !row.error) drain(row)
        else notify()
      })
    notify()
  }

  function saveRun(run) {
    if (!ready) throw new Error('Wait for Supabase to load your runs.')
    const row = rows.get(run.id) || { id: run.id }
    if (row.deleting || (row.revision && !row.payload)) throw conflict()
    row.summary = summariseRun(run)
    row.payload = structuredClone(run)
    row.dirty = true
    rows.set(run.id, row)
    drain(row)
  }

  async function flush(id) {
    const row = rows.get(id)
    if (!row) return
    while (row.writing) await row.writing
    if (row.error) throw new Error(row.error)
  }

  async function checkCurrent(id) {
    await flush(id)
    const row = rows.get(id)
    const remote = unwrap(await owned(table().select('revision')).eq('id', id).maybeSingle())
    if (remote?.revision !== row?.revision) throw conflict()
  }

  async function deleteRun(id) {
    const row = rows.get(id)
    if (!row || row.deleting) throw conflict()
    row.deleting = true
    try {
      await flush(id)
      const deleted = unwrap(await owned(table().delete()).eq('id', id).eq('revision', row.revision).select('id').maybeSingle())
      if (!deleted) throw conflict()
      rows.delete(id)
      notify()
    } finally { row.deleting = false }
  }

  return {
    owner, load, open, listRuns, saveRun, deleteRun, flush, checkCurrent,
    readRun: id => structuredClone(rows.get(id)?.payload || null),
    readExamplePreferences: () => structuredClone(rows.get(EXAMPLE)?.payload?.preferences || {}),
    saveExamplePreferences(preferences) {
      saveRun({ id: EXAMPLE, preferences })
      return true
    },
    async migrate(run) {
      if (rows.has(run.id) || run.id === EXAMPLE) throw conflict()
      saveRun(run)
      await flush(run.id)
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    status() {
      const all = [...rows.values()]
      return { ready, saving: all.some(row => row.writing), error: loadError || all.find(row => row.error)?.error || '' }
    },
    retry() {
      if (!ready) return load()
      for (const row of rows.values()) {
        if (row.error) { row.error = ''; drain(row) }
      }
    },
  }
}
