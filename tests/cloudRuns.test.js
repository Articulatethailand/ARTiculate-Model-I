import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createCloudRuns } from '../src/signalDiscovery/cloudRuns.js'
import { importRunFiles } from '../src/signalDiscovery/importRun.js'

// Use the real PostgREST query builder with an in-memory, one-row-per-page endpoint.
// Database permissions are tested separately in database/signal-discovery-runs.sql.
function backend() {
  const rows = new Map()
  const state = { rows, offline: false, loseResponse: false }
  async function fetch(url, options) {
    const { pathname, searchParams: params } = new URL(url)
    assert.equal(pathname, '/rest/v1/signal_discovery_runs')
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
    if (state.offline) return json({ message: 'offline', code: 'offline' }, 403)
    const key = r => r.owner_id + '/' + r.id
    const body = options.body && JSON.parse(options.body)
    const selected = [...rows.values()].filter(row => ['owner_id', 'id', 'revision'].every(field =>
      !params.has(field) || params.get(field) === 'eq.' + row[field]))
    let result = selected
    if (options.method === 'POST') {
      if (rows.has(key(body))) return json({ code: '23505', message: 'duplicate' }, 409)
      rows.set(key(body), body)
      result = [body]
    } else if (options.method === 'PATCH') {
      for (const row of selected) Object.assign(row, body)
    } else if (options.method === 'DELETE') {
      for (const row of selected) rows.delete(key(row))
    } else {
      const offset = Number(params.get('offset') || 0)
      result = selected.slice(offset, offset + 1)
    }
    if (state.loseResponse) { state.loseResponse = false; return json({ message: 'response lost' }, 400) }
    const fields = params.get('select').split(',')
    const data = result.map(row => Object.fromEntries(fields.map(field => [field, row[field]])))
    return json(options.method === 'GET' ? data : data[0] || null)
  }
  const client = createClient('https://example.test', 'fake-key', { realtime: { transport: class {} }, global: { fetch }, auth: { persistSession: false, autoRefreshToken: false } })
  state.open = async (owner = 'researcher') => {
    const store = createCloudRuns(client, owner)
    await store.load()
    return store
  }
  return state
}

const run = (id = 'job') => ({
  id, label: 'Synthetic run', created_at: '2026-12-21', status: 'running',
  note_ids: ['n1'], file_notes: [{ note_id: 'n1', text: 'A synthetic note' }], tags: {},
})

test('checkpoints, completed results, edits and review choices survive a fresh session', async () => {
  const db = backend()
  const first = await db.open()
  const job = run()
  first.saveRun(job)
  job.tags.n1 = { note_id: 'n1' }
  first.saveRun(job)
  await first.flush(job.id)
  const next = await db.open()
  assert.deepEqual(next.readRun(job.id), job)
  Object.assign(job, { status: 'done', output: { categories: [] }, reviewed_note_ids: ['n1'], review_edits: { n1: {} },
    signal_edits: { s1: { text: 'Changed' } }, selection_confirmation: { confirmed_at: 'now' }, runLog: { prompts: ['test'] } })
  next.saveRun(job)
  next.saveExamplePreferences({ reviewed_note_ids: ['sample'] })
  await next.flush(job.id)
  await next.flush('example-preferences')
  const reopened = await db.open()
  assert.deepEqual(reopened.readRun(job.id), job)
  assert.deepEqual(reopened.readExamplePreferences(), { reviewed_note_ids: ['sample'] })
  assert.equal(reopened.listRuns().length, 1)
  assert.equal((await db.open('other')).listRuns().length, 0)
})

test('no ten-run eviction, no implicit migration, no stale overwrite or resurrection', async () => {
  const db = backend()
  const first = await db.open()
  for (let n = 0; n < 12; n++) await first.migrate(run('job' + n))
  const other = await db.open()
  assert.equal(other.listRuns().length, 12)
  await assert.rejects(other.migrate(run('job0')), /another device/)
  await other.open('job5')
  first.saveRun({ ...run('job5'), label: 'Newer' })
  await first.flush('job5')
  await assert.rejects(other.checkCurrent('job5'), /another device/)
  other.saveRun(run('job5'))
  await assert.rejects(other.flush('job5'), /another device/)
  assert.equal(db.rows.get('researcher/job5').summary.label, 'Newer')
  await other.open('job6')
  await first.deleteRun('job6')
  other.saveRun(run('job6'))
  await assert.rejects(other.flush('job6'), /deleted/)
  assert.equal(db.rows.has('researcher/job6'), false)
})

test('failed loads and writes stay visible and retry without falling back to browser storage', async () => {
  const db = backend()
  db.offline = true
  const store = await db.open()
  assert.match(store.status().error, /offline/)
  assert.throws(() => store.saveRun(run()), /Wait/)
  db.offline = false
  await store.retry()
  db.loseResponse = true
  store.saveRun(run())
  await assert.rejects(store.flush('job'), /response lost/)
  store.saveRun({ ...run(), status: 'stopped' })
  store.retry()
  await store.flush('job')
  assert.equal((await db.open()).readRun('job').status, 'stopped')
  assert.equal(store.status().error, '')
})

test('Download everything imports original tags and edits without replaying the AI or publishing a rubric', async () => {
  const data = {
    signal_catalogue: { output_type: 'communication_signal_catalogue', categories: [], provenance: { notes_analysed: 1 } },
    tags: [{ note_id: 'n1', features: [{ feature_id: 'G001', confidence: 'low', doubt: 'Unclear.' }] }],
    signal_edits: { s1: { text: 'Changed' } }, review_edits: { n1: {} }, reviewed_note_ids: ['n1'],
    excluded_signal_ids: ['s2'], feature_catalogue: { features: [] }, for_model_2: { categories: [] },
  }
  const result = await importRunFiles([new File([JSON.stringify(data)], 'signal_discovery_run.json')])
  assert.equal(result.output.review_summary.notes_flagged, 1)
  assert.deepEqual(result.tags.n1, data.tags[0])
  assert.deepEqual(result.signal_edits, data.signal_edits)
  assert.deepEqual(result.reviewed_note_ids, ['n1'])
  assert.deepEqual(result.excluded_signal_ids, ['s2'])
  assert.equal(result.rubric_publication, undefined)
})

test('the last edit is saved even when it arrives as the previous write finishes', async () => {
  const db = backend()
  const store = await db.open()
  // Exercise each microtask boundary of a save, including writer cleanup.
  for (let delay = 0; delay < 60; delay++) {
    const job = run('edit' + delay)
    store.saveRun(job)
    for (let i = 0; i < delay && store.status().saving; i++) await Promise.resolve()
    const finished = !store.status().saving
    store.saveRun({ ...job, reviewed_note_ids: ['n1'] })
    await store.flush(job.id)
    assert.deepEqual(db.rows.get('researcher/' + job.id).payload.reviewed_note_ids, ['n1'])
    if (finished) break
  }
})
