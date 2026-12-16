import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchAllRows } from '../src/lib/fetchAllRows.js'
import { notesFromSessions, prepareNotes } from '../model1/src/notes.js'

// a stand-in for a Supabase select that, like the real API, returns at most serverLimit rows per request
function fakeTable(rows, { serverLimit = 1000, failAt = -1 } = {}) {
  const calls = []
  const makeQuery = () => ({
    range(from, to) {
      calls.push([from, to])
      if (calls.length - 1 === failAt) return Promise.resolve({ data: null, error: { message: 'Synthetic network failure' } })
      return Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + serverLimit)), error: null })
    },
  })
  return { makeQuery, calls }
}

const rows = (count) => Array.from({ length: count }, (_, i) => ({ id: `row-${i}` }))

test('reads every page past the 1,000-row default limit', async () => {
  const table = fakeTable(rows(2500))
  const result = await fetchAllRows(table.makeQuery)
  assert.equal(result.length, 2500)
  assert.equal(new Set(result.map((row) => row.id)).size, 2500)
  assert.deepEqual(table.calls[0], [0, 999])
})

test('does not stop early when the server limit is lower than the page size', async () => {
  const table = fakeTable(rows(1200), { serverLimit: 500 })
  assert.equal((await fetchAllRows(table.makeQuery)).length, 1200)
})

test('returns an empty list for an empty table', async () => {
  assert.deepEqual(await fetchAllRows(fakeTable([]).makeQuery), [])
})

test('a failed page fails the whole load instead of returning partial rows', async () => {
  const table = fakeTable(rows(2500), { failAt: 1 })
  await assert.rejects(fetchAllRows(table.makeQuery), /Synthetic network failure/)
})

test('all saved completed notes become Model 1 input, beyond one page', async () => {
  const noteRows = rows(2500).map((row, i) => ({ id: `note-${i}`, session_id: `session-${i % 5}`, timestamp_seconds: i, note_text: `Synthetic observation ${i}.` }))
  const loaded = await fetchAllRows(fakeTable(noteRows).makeQuery)
  const sessions = Array.from({ length: 5 }, (_, s) => ({
    recordingCode: `SYN-${s}`,
    facilitatorId: `facilitator-${s}`,
    status: s === 4 ? 'draft' : 'completed',
    notes: loaded.filter((note) => note.session_id === `session-${s}`).map((note) => ({ id: note.id, timestampSeconds: Number(note.timestamp_seconds), text: note.note_text })),
  }))
  const prepared = prepareNotes(notesFromSessions(sessions))
  assert.equal(prepared.notes.length, 2000)
  assert.equal(prepared.skipped.drafts, 500)
  assert.deepEqual(Object.keys(prepared.notes[0]).sort(), ['facilitator_id', 'note_id', 'recording_id', 'session_status', 'text', 'timestamp_seconds'])
  assert.equal(prepareNotes(notesFromSessions(sessions), { includeDrafts: true }).notes.length, 2500)
})
