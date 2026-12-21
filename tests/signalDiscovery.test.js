import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { notesFromSessions, prepareNotes } from '../model1/src/notes.js'
import { catalogueFromFile } from '../src/signalDiscovery/catalogueSource.js'
import { deleteRun, listRuns, readRun, saveRun } from '../src/signalDiscovery/runStore.js'
import { importRunFiles } from '../src/signalDiscovery/importRun.js'
import { createSignalJobs } from '../server/signalJobs.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Exercise the server worker with a fake model, independently of any browser connection.
const jobManagers = new WeakMap()
let currentJob = null
async function startRun({ run, notes, catalogue, storage, client }) {
  let entry = jobManagers.get(storage)
  if (!entry) {
    entry = { client, dir: mkdtempSync(join(tmpdir(), 'signal-jobs-')) }
    entry.jobs = createSignalJobs({ dir: entry.dir, clientFactory: () => entry.client })
    jobManagers.set(storage, entry)
  }
  entry.client = client
  entry.jobs.start({ run, notes, catalogue })
  currentJob = { jobs: entry.jobs, id: run.id }
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const snapshot = entry.jobs.get(run.id)
    if (snapshot.run.status !== 'running') {
      saveRun(snapshot.run, storage)
      currentJob = null
      return snapshot.run
    }
  }
}
function stopRun() { if (currentJob) currentJob.jobs.stop(currentJob.id) }

// a stand-in for window.localStorage, optionally with a size limit to imitate a full browser
function memoryStorage(limit = Infinity) {
  const items = new Map()
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => {
      if (String(value).length > limit) throw new Error('QuotaExceededError')
      items.set(key, String(value))
    },
    removeItem: (key) => items.delete(key),
    keys: () => [...items.keys()],
  }
}

const sessions = [
  { recordingCode: 'TA-1', facilitatorId: 'fac-a', status: 'completed', notes: [{ id: 'n1', timestampSeconds: 12, text: 'Reflected the cost worry.' }, { id: 'n2', timestampSeconds: 40, text: '' }] },
  { recordingCode: 'TA-1', facilitatorId: 'fac-b', status: 'draft', notes: [{ id: 'n3', timestampSeconds: 15, text: 'Brushed off her worry.' }] },
]

test('app sessions become model 1 notes, drafts and empty notes left out by default', () => {
  const notes = notesFromSessions(sessions)
  assert.deepEqual(notes[0], { note_id: 'n1', recording_id: 'TA-1', facilitator_id: 'fac-a', session_status: 'completed', timestamp_seconds: 12, text: 'Reflected the cost worry.' })
  const prepared = prepareNotes(notes)
  assert.deepEqual(prepared.notes.map((note) => note.note_id), ['n1'])
  assert.deepEqual(prepared.skipped, { drafts: 1, empty: 1 })
  assert.equal(prepareNotes(notes, { includeDrafts: true }).notes.length, 2)
})

test('the feature list loads from the extracted json and keeps a hash of the file', async () => {
  const bytes = readFileSync('model1/catalogue/feature_catalogue.json')
  const catalogue = await catalogueFromFile(new File([bytes], 'feature_catalogue.json'))
  assert.equal(catalogue.features.length, 102)
  assert.equal(catalogue.label, 'feature_catalogue.json')
  assert.match(catalogue.sha256, /^[0-9a-f]{64}$/)
  await assert.rejects(catalogueFromFile(new File(['{"features":[]}'], 'empty.json')), /no features/)
})

test('saved runs are listed newest first, capped, deleted, and slimmed when storage is full', () => {
  const storage = memoryStorage()
  for (let i = 0; i < 12; i += 1) saveRun({ id: `run-${i}`, label: `Run ${i}`, status: 'done', created_at: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z`, tags: {} }, storage)
  const runs = listRuns(storage)
  assert.equal(runs.length, 10)
  assert.equal(runs[0].id, 'run-11')
  assert.equal(readRun('run-0', storage), null)
  deleteRun('run-11', storage)
  assert.equal(listRuns(storage)[0].id, 'run-10')

  const tight = memoryStorage(400)
  saveRun({ id: 'big', label: 'Big', status: 'done', created_at: '2026-12-14T00:00:00Z', tags: {}, runLog: { run_id: 'big', prompts: { tagging_system: 'x'.repeat(1000) }, synthesis_calls: [] } }, tight)
  assert.equal(readRun('big', tight).runLog.prompts, undefined)
  assert.match(readRun('big', tight).runLog.trimmed, /storage was full/)
})

test('confirmed runs survive the recent-run limit', () => {
  const storage = memoryStorage()
  const confirmed = { id: 'confirmed', label: 'Confirmed', status: 'done', created_at: '2026-01-01', tags: {}, selection_confirmation: { confirmed_at: '2026-01-01', catalogue: { categories: [{ signals: [{ signal_id: 'SIG-001' }] }] } } }
  saveRun(confirmed, storage)
  for (let i = 0; i < 12; i += 1) saveRun({ id: `new-${i}`, label: `New ${i}`, status: 'done', created_at: `2026-12-${String(i + 1).padStart(2, '0')}`, tags: {} }, storage)
  assert.deepEqual(readRun('confirmed', storage), confirmed)
  assert.equal(listRuns(storage).length, 11)
  assert.equal(readRun('new-0', storage), null)
})

test('results from a command line run folder can be opened in the app', async () => {
  const output = JSON.parse(readFileSync('model1/contract/sample_signal_catalogue.json', 'utf8'))
  output.provenance = { run_id: 'cli-run', tagging_model: 'qwen3:8b', synthesis_model: 'qwen3.5:4b', generated_at: '2026-12-14T05:00:00Z' }
  const tags = [
    { note_id: 'n1', text: 'first', features: [] },
    { note_id: 'n1', text: 'first again after resume', features: [] },
    { note_id: 'n2', text: 'second', features: [] },
  ].map((tag) => JSON.stringify(tag)).join('\n')
  const run = await importRunFiles([
    new File([JSON.stringify(output)], 'signal_catalogue.json'),
    new File([tags], 'tags.jsonl'),
    new File([JSON.stringify({ precision: 0.9, recall: 0.7, f1: 0.79 })], 'evaluation.json'),
  ])
  assert.equal(run.source, 'imported')
  assert.equal(run.label, 'cli-run (opened from files)')
  assert.deepEqual(Object.keys(run.tags), ['n1', 'n2'])
  assert.equal(run.tags.n1.text, 'first again after resume')
  assert.equal(run.evaluation.f1, 0.79)
  await assert.rejects(importRunFiles([new File([tags], 'tags.jsonl')]), /signal_catalogue\.json/)
})

// fake ollama that answers every step. with holdAfterFirst it answers the first note, then
// waits on the next one until the run is stopped, so a stop always lands part way through
function fakeOllama({ holdAfterFirst = false } = {}) {
  const calls = []
  let tagCalls = 0
  return {
    calls,
    host: 'http://fake',
    version: async () => ({ version: 'fake' }),
    show: async () => ({ details: {}, capabilities: ['completion'] }),
    tags: async () => ({ models: [] }),
    chat: async ({ messages, signal }) => {
      calls.push(messages[1].content)
      if (messages[1].content.startsWith('Facilitator note')) tagCalls += 1
      if (holdAfterFirst && tagCalls > 1 && signal && !signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' })
      const system = messages[0].content
      if (system.includes('Decide which communication features')) {
        const text = messages[1].content.split('"""\n')[1].split('\n"""')[0]
        return { message: { content: JSON.stringify({ features: [{ evidence: text.slice(0, 8), feature_id: 'G010', occurrence: 'present', facilitator_view: 'positive', confidence: 'high' }], new_behaviour: '', relevant: true }) } }
      }
      if (system.includes('Group them into broader competency categories')) {
        return { message: { content: JSON.stringify({ categories: [{ category: 'Listening', description: 'x', item_keys: ['G010'] }] }) } }
      }
      const evidence = JSON.parse(messages[1].content.match(/evidence records: (\[.*\])/)[1])
      return { message: { content: JSON.stringify({ signals: [{ signal: 'Restates the customer\'s concern.', item_keys: ['G010'], evidence_note_ids: evidence.map((record) => record.note_id), importance_score: 4.5, rationale: 'Noticed often.' }] }) } }
    },
  }
}

const catalogue = { features: [{ id: 'G010', name: 'Simple reflection', behaviour: 'Restates the meaning', category: 'Listening', competency_ids: [], lg_ids: [] }], competencies: [] }
const notes = [1, 2, 3].map((n) => ({ note_id: `n${n}`, recording_id: 'TA-1', facilitator_id: `fac-${n}`, session_status: 'completed', timestamp_seconds: n * 100, text: `Reflected worry number ${n}.` }))
// waits until a run has saved its first tag
async function untilFirstTag(jobs, id) {
  while (!Object.keys(jobs.get(id)?.run.tags || {}).length) await new Promise((resolve) => setTimeout(resolve, 5))
}
function newRun(id) {
  return { id, source: 'app', label: 'test', status: 'running', created_at: '2026-12-14T00:00:00Z', config: { model: 'fake', synthesisModel: 'fake', dataStatus: 'Test.', catalogue: { label: 'c', sha256: 'c' }, annotations: { sha256: 'a' } }, note_ids: notes.map((n) => n.note_id), tags: {} }
}

test('hosted runner checkpoints in the account store and waits for the initial save before tagging', async () => {
  const { createRunner } = await import('../src/signalDiscovery/runner.js')
  const client = fakeOllama()
  const snapshots = []
  let release
  const firstWrite = new Promise(resolve => { release = resolve })
  const runner = createRunner({
    owner: 'researcher',
    saveRun: run => snapshots.push(structuredClone(run)),
    flush: () => firstWrite,
  }, () => client)
  const result = new Promise(resolve => runner.subscribe(progress => {
    if (!runner.activeRunId() && ['done', 'failed'].includes(progress.stage)) resolve(progress.stage)
  }))
  const started = runner.startRun({ run: newRun('cloud'), notes, catalogue })
  assert.deepEqual(snapshots[0].file_notes, notes)
  assert.equal(client.calls.length, 0)
  release()
  await started
  assert.equal(await result, 'done')
  assert.ok(snapshots.some(snapshot => Object.keys(snapshot.tags).length === 1))
  assert.equal(snapshots.at(-1).status, 'done')
  assert.equal(snapshots.at(-1).output.provenance.notes_analysed, notes.length)
})

test('a background run saves each tag without the note text and finishes with the model 2 output', async () => {
  const storage = memoryStorage()
  const run = await startRun({ run: newRun('r1'), notes, catalogue, storage, client: fakeOllama() })
  assert.equal(run.status, 'done')
  const saved = readRun('r1', storage)
  assert.equal(Object.keys(saved.tags).length, 3)
  assert.equal('text' in saved.tags.n1, false)
  assert.equal(saved.output.output_type, 'communication_signal_catalogue')
  assert.equal(saved.output.categories[0].signals[0].facilitator_count, 3)
  assert.equal(saved.runLog.models.tagging.name, 'fake')
})

test('a new version records its confirmed parent and analyses all supplied notes again', async () => {
  const storage = memoryStorage()
  const versionFrom = { run_id: 'old-version', label: 'Old version', confirmed_at: '2026-12-14T00:00:00Z', new_notes: 1 }
  const run = newRun('new-version')
  run.config.versionFrom = versionFrom
  const client = fakeOllama()
  const result = await startRun({ run, notes, catalogue, storage, client })
  assert.equal(result.status, 'done')
  assert.equal(client.calls.filter((content) => content.startsWith('Facilitator note')).length, notes.length)
  assert.deepEqual(result.output.provenance.version_from, versionFrom)
})

test('a stopped run keeps its progress and resumes without re-reading finished notes', async () => {
  const storage = memoryStorage()
  const first = fakeOllama({ holdAfterFirst: true })
  const running = startRun({ run: newRun('r2'), notes, catalogue, storage, client: first })
  await untilFirstTag(currentJob.jobs, 'r2')
  stopRun()
  const stopped = await running
  assert.equal(stopped.status, 'stopped')
  const tagged = Object.keys(readRun('r2', storage).tags).length
  assert.ok(tagged >= 1 && tagged < 3, `expected a partial run, got ${tagged} tags`)

  const second = fakeOllama()
  const resumed = await startRun({ run: readRun('r2', storage), notes, catalogue, storage, client: second })
  assert.equal(resumed.status, 'done')
  const retagged = second.calls.filter((content) => content.startsWith('Facilitator note')).length
  assert.equal(retagged, 3 - tagged)
})

test('background checkpoints can be recovered after the server stops', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'signal-restart-'))
  const slow = fakeOllama({ holdAfterFirst: true })
  const jobs = createSignalJobs({ dir, clientFactory: () => slow })
  jobs.start({ run: newRun('restart'), notes, catalogue })
  await untilFirstTag(jobs, 'restart')
  jobs.stop('restart')
  while (jobs.get('restart').run.status === 'running') await new Promise((resolve) => setTimeout(resolve, 5))
  const partial = jobs.get('restart').run
  const completed = Object.keys(partial.tags).length
  assert.ok(completed > 0 && completed < notes.length)
  const nextClient = fakeOllama()
  const restarted = createSignalJobs({ dir, clientFactory: () => nextClient })
  assert.equal(restarted.list()[0].run.status, 'stopped')
  // A stale browser copy must not replace the saved inputs or progress.
  restarted.start({ run: { ...newRun('restart'), tags: {} }, notes: [], catalogue: {} })
  while (restarted.get('restart').run.status === 'running') await new Promise((resolve) => setTimeout(resolve, 5))
  const finished = restarted.get('restart').run
  assert.equal(finished.status, 'done')
  assert.equal(finished.file_notes.length, notes.length)
  assert.equal(nextClient.calls.filter((content) => content.startsWith('Facilitator note')).length, notes.length - completed)
  restarted.remove('restart')
  assert.equal(restarted.list().length, 0)
})

test('a rebuild after review goes straight to the signals without reading the notes again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'signal-rebuild-'))
  const client = fakeOllama()
  const jobs = createSignalJobs({ dir, clientFactory: () => client })
  // tags as the page sends them after review: every note already read, one changed by a person
  const tags = Object.fromEntries(notes.map((note) => [note.note_id, { note_id: note.note_id, recording_id: note.recording_id, facilitator_id: note.facilitator_id, timestamp_seconds: note.timestamp_seconds, relevant: true, new_behaviour: '', features: [{ feature_id: 'G010', evidence: note.text.slice(0, 8), evidence_verified: true, confidence: 'medium', doubt: 'Could be another feature.' }] }]))
  tags.n1 = { ...tags.n1, reviewed: { at: '2026-12-15T00:00:00Z' }, features: [{ ...tags.n1.features[0], confidence: null, doubt: '', reviewed: { decision: 'changed', from: 'G020' } }] }
  tags.n3.features[0].confidence = 'low'
  const run = { ...newRun('rebuilt'), tags, config: { ...newRun('rebuilt').config, reviewedFrom: { run_id: 'r-before', label: 'before', notes_reviewed: 1, changes: 1 } } }
  jobs.start({ run, notes, catalogue })
  while (jobs.get('rebuilt').run.status === 'running') await new Promise((resolve) => setTimeout(resolve, 5))
  const done = jobs.get('rebuilt').run
  assert.equal(done.status, 'done')
  assert.equal(client.calls.filter((content) => content.startsWith('Facilitator note')).length, 0)
  assert.deepEqual(done.output.provenance.reviewed_from, { run_id: 'r-before', label: 'before', notes_reviewed: 1, changes: 1 })
  // Only the low-confidence match needs review. The medium-confidence doubt is preserved.
  assert.deepEqual(done.review.map((item) => item.note_id), ['n3'])
  assert.equal(done.tags.n2.features[0].doubt, 'Could be another feature.')
  assert.equal(done.output.review_summary.notes_flagged, 1)
})

test('an interrupted server job is shown as resumable after restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signal-interrupted-'))
  const job = { run: { ...newRun('interrupted'), status: 'running' }, notes, catalogue, progress: { stage: 'tagging' } }
  writeFileSync(join(dir, 'interrupted.json'), JSON.stringify(job))
  const jobs = createSignalJobs({ dir, clientFactory: fakeOllama })
  assert.equal(jobs.list()[0].run.status, 'interrupted')
  assert.match(jobs.get('interrupted').progress.message, /Resume/)
})

test('only the chosen signals go to model 2, re-ranked within each category with their ids kept', async () => {
  const { selectSignals, selectedIdsFor } = await import('../model1/src/selection.js')
  const sample = JSON.parse(readFileSync('model1/contract/sample_signal_catalogue.json', 'utf8'))
  assert.equal(selectedIdsFor(sample).length, 12)
  // sig-003 and sig-006 score below 4.5, so they can be left out
  assert.deepEqual(selectedIdsFor(sample, ['SIG-003', 'SIG-006']).slice(0, 4), ['SIG-001', 'SIG-002', 'SIG-004', 'SIG-005'])

  // keep SIG-002 and SIG-003 from the first category, nothing from the second, SIG-009 from the third
  const picked = selectSignals(sample, ['SIG-002', 'SIG-003', 'SIG-009'], { selectedAt: '2026-12-14T09:00:00Z' })
  assert.deepEqual(picked.categories.map((category) => category.category_id), ['CAT-01', 'CAT-03'])
  assert.deepEqual(picked.categories[0].signals.map((signal) => [signal.signal_id, signal.rank]), [['SIG-002', 1], ['SIG-003', 2]])
  assert.deepEqual(picked.categories[1].signals.map((signal) => [signal.signal_id, signal.rank]), [['SIG-009', 1]])
  assert.equal(picked.selection.selected_signals, 3)
  assert.equal(picked.selection.total_signals, 12)
  assert.equal(picked.selection.excluded_signal_ids.length, 9)
  assert.equal(picked.output_type, 'communication_signal_catalogue')
  // the original catalogue is left untouched
  assert.equal(sample.categories[0].signals[1].rank, 2)
})

test('signals scoring 4.5 or above are always selected, even if a run listed them as left out', async () => {
  const { selectedIdsFor, isAlwaysIncluded, ALWAYS_INCLUDED_SCORE } = await import('../model1/src/selection.js')
  assert.equal(ALWAYS_INCLUDED_SCORE, 4.5)
  const catalogue = { categories: [
    { category_id: 'CAT-01', signals: [{ signal_id: 'SIG-001', importance_score: 4.8 }, { signal_id: 'SIG-002', importance_score: 4.5 }] },
    { category_id: 'CAT-02', signals: [{ signal_id: 'SIG-003', importance_score: 4.4 }, { signal_id: 'SIG-004', importance_score: 3 }] },
  ] }
  assert.deepEqual(catalogue.categories.flatMap((c) => c.signals).map(isAlwaysIncluded), [true, true, false, false])
  // trying to leave out everything only removes the ones below 4.5
  assert.deepEqual(selectedIdsFor(catalogue, ['SIG-001', 'SIG-002', 'SIG-003', 'SIG-004']), ['SIG-001', 'SIG-002'])
  assert.deepEqual(selectedIdsFor(catalogue, ['SIG-004']), ['SIG-001', 'SIG-002', 'SIG-003'])
  // a missing score is treated as not always included
  assert.equal(isAlwaysIncluded({ signal_id: 'SIG-009' }), false)
})

test('a run shows its model once when tagging and signal writing used the same one', async () => {
  const { modelLabel } = await import('../src/signalDiscovery/runStore.js')
  assert.equal(modelLabel({ tagging_model: 'deepseek-v4.1-flash', synthesis_model: 'deepseek-v4.1-flash' }), 'deepseek-v4.1-flash')
  assert.equal(modelLabel({ tagging_model: 'qwen3:8b', synthesis_model: 'qwen3.5:4b' }), 'qwen3:8b (tagging) + qwen3.5:4b (signals)')
  // older runs may only have saved the tagging model
  assert.equal(modelLabel({ tagging_model: 'qwen3:8b' }), 'qwen3:8b')
})

test('the saved run list counts always included signals as selected', async () => {
  const { summariseRun } = await import('../src/signalDiscovery/runStore.js')
  const run = { id: 'r1', output: { categories: [{ signals: [{ signal_id: 'SIG-001', importance_score: 4.9 }, { signal_id: 'SIG-002', importance_score: 3.1 }] }] }, excluded_signal_ids: ['SIG-001', 'SIG-002'] }
  assert.equal(summariseRun(run).selected_count, 1)
  assert.equal(summariseRun(run).signal_count, 2)
})

test('notes are flagged for review with the reason, and linked features count as agreeing', async () => {
  const { findReviewItems, summariseReview, attachReview } = await import('../model1/src/review.js')
  const features = new Map([
    ['G005', { id: 'G005', name: 'Elicit priorities' }],
    ['I010', { id: 'I010', name: 'Priorities among goals', linked_general_id: 'G005' }],
    ['G032', { id: 'G032', name: 'Respect a request for time' }],
    ['G034', { id: 'G034', name: 'Offer relevant choice' }],
  ])
  const tag = (id, extra = {}) => ({ feature_id: id, evidence: 'x', confidence: 'high', evidence_verified: true, ...extra })
  const results = [
    { note_id: 'same', features: [tag('I010')], relevant: true },
    { note_id: 'swap', features: [tag('G034')], relevant: true },
    { note_id: 'doubt', features: [tag('G032', { doubt: 'could be G034' })], relevant: true },
    { note_id: 'quote', features: [tag('G032', { evidence_verified: false, evidence: 'made up' })], relevant: true },
    { note_id: 'new', features: [], new_behaviour: 'Uses the customer name.', relevant: true },
    { note_id: 'off', features: [], relevant: false },
    { note_id: 'broke', features: [], error: 'timeout' },
  ]
  const checks = {
    same: { features: [tag('G005')], relevant: true },
    swap: { features: [tag('G032')], relevant: true },
    doubt: { features: [tag('G032')], relevant: true },
    off: { features: [], relevant: false },
  }
  const items = findReviewItems(results, checks, features)
  const reasons = Object.fromEntries(items.map((item) => [item.note_id, item.reasons.map((r) => r.text).join(' | ')]))
  assert.equal(reasons.same, undefined)
  assert.equal(reasons.off, undefined)
  assert.equal(reasons.swap, 'A second check tagged G032 Respect a request for time instead of G034 Offer relevant choice.')
  assert.equal(reasons.doubt, 'Unsure about G032 Respect a request for time: could be G034')
  assert.match(reasons.quote, /"made up"\) is not in the note/)
  assert.match(reasons.new, /not in the Excel: Uses the customer name/)
  assert.match(reasons.broke, /could not read this note: timeout/)

  const summary = summariseReview(items, results.length, true)
  assert.equal(summary.notes_flagged, 5)
  const catalogue = attachReview({ categories: [{ category_id: 'CAT-01', signals: [
    { signal_id: 'SIG-001', source_feature_ids: ['G034'], evidence_note_ids: ['swap'] },
    { signal_id: 'SIG-002', source_feature_ids: ['G005', 'I010'], evidence_note_ids: ['same'] },
  ] }] }, items, summary)
  assert.equal(catalogue.review_summary.notes_flagged, 5)
  assert.equal(catalogue.categories[0].signals[0].needs_review, true)
  assert.match(catalogue.categories[0].signals[0].review_reasons[0].reason, /instead of G034/)
  assert.equal(catalogue.categories[0].signals[1].needs_review, false)
})

test('resuming an older background run skips the second pass and preserves its old data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'signal-legacy-'))
  const client = fakeOllama()
  const run = newRun('r3')
  run.status = 'stopped'
  run.config.checkModel = 'checker'
  run.tags.n1 = { ...notes[0], features: [{ feature_id: 'G010', evidence: 'Reflected', evidence_verified: true, occurrence: 'present', facilitator_view: 'positive', confidence: 'high' }], new_behaviour: '', relevant: true }
  run.checks = { n1: { note_id: 'n1', features: [] } }
  writeFileSync(join(dir, 'r3.json'), JSON.stringify({ run, notes, catalogue, progress: { stage: 'stopped' } }))
  const jobs = createSignalJobs({ dir, clientFactory: () => client })
  jobs.start({ run: { id: 'r3' } })
  while (jobs.get('r3').run.status === 'running') await new Promise((resolve) => setTimeout(resolve, 5))
  const saved = jobs.get('r3').run
  assert.equal(saved.status, 'done')
  assert.equal(client.calls.filter((content) => content.startsWith('Facilitator note')).length, notes.length - 1)
  assert.equal(saved.config.checkModel, undefined)
  assert.equal(saved.legacy_check_model, 'checker')
  assert.deepEqual(saved.legacy_checks, { n1: { note_id: 'n1', features: [] } })
  assert.equal(saved.output.review_summary.second_opinion_used, false)
  assert.equal(saved.output.provenance.check_model, null)
})

test('a command line run folder with a second opinion opens with its checks', async () => {
  const output = JSON.parse(readFileSync('model1/contract/sample_signal_catalogue.json', 'utf8'))
  const line = (id) => JSON.stringify({ note_id: id, features: [] })
  const run = await importRunFiles([
    new File([JSON.stringify(output)], 'signal_catalogue.json'),
    new File([line('n1')], 'tags.jsonl'),
    new File([line('n1')], 'second_opinion.jsonl'),
  ])
  assert.deepEqual(Object.keys(run.tags), ['n1'])
  assert.deepEqual(Object.keys(run.checks), ['n1'])
})

test('the built-in feature list loads from the json text with the same hash as the file', async () => {
  const { builtInCatalogue, catalogueFromFile } = await import('../src/signalDiscovery/catalogueSource.js')
  const text = readFileSync('model1/catalogue/feature_catalogue.json', 'utf8')
  const builtIn = await builtInCatalogue(text)
  assert.equal(builtIn.features.length, 102)
  assert.equal(builtIn.source, 'built-in')
  const fromFile = await catalogueFromFile(new File([text], 'feature_catalogue.json'))
  assert.equal(fromFile.sha256, builtIn.sha256)
  assert.equal(fromFile.source, 'file')
})

test('the fake sample becomes notes without its expected answers', async () => {
  const { notesFromSample } = await import('../model1/src/notes.js')
  const sample = JSON.parse(readFileSync('model1/sample-data/fake_annotations.json', 'utf8'))
  const notes = notesFromSample(sample)
  assert.equal(notes.length, 54)
  assert.equal(prepareNotes(notes).notes.length, 52)
  assert.equal(new Set(notes.map((note) => note.recording_id)).size, 4)
  assert.equal('gold' in notes[0], false)
  assert.deepEqual(Object.keys(notes[0]).sort(), ['facilitator_id', 'note_id', 'recording_id', 'session_status', 'text', 'timestamp_seconds'])
})
