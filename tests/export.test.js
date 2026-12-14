import test from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { buildWorkbook } from '../src/lib/annotationData.js'

const notesHeaders = ['Recording ID', 'Facilitator ID', 'Session status', 'Note ID', 'Timestamp (seconds)', 'Timestamp', 'Original note text', 'Video filename', 'Created at', 'Updated at']
const sessionsHeaders = ['Recording ID', 'Facilitator ID', 'Session status', 'Video filename', 'Number of notes', 'Created at', 'Updated at']

function session(facilitatorId, notes = []) {
  return {
    recordingCode: 'SYNTHETIC-001', facilitatorId, facilitatorLabel: 'Same display name',
    status: 'draft', videoFilename: 'synthetic.webm', notes,
    createdAt: '2026-12-11T00:00:00Z', serverUpdatedAt: '2026-12-11T01:00:00Z',
  }
}

function roundTrip(sessions) {
  const data = XLSX.write(buildWorkbook(sessions), { type: 'buffer', bookType: 'xlsx' })
  return XLSX.read(data, { type: 'buffer' })
}

test('existing export sheets and columns retain distinct authenticated reviewer IDs', () => {
  const note = { id: 'note-a', timestampSeconds: 12.345, text: 'Synthetic observation', createdAt: '2026-12-11T00:01:00Z', updatedAt: '2026-12-11T00:02:00Z' }
  const book = roundTrip([session('reviewer-a', [note]), session('reviewer-b', [{ ...note, id: 'note-b' }])])
  assert.deepEqual(book.SheetNames, ['Notes', 'Sessions', 'Summary'])
  const notes = XLSX.utils.sheet_to_json(book.Sheets.Notes)
  const sessions = XLSX.utils.sheet_to_json(book.Sheets.Sessions)
  assert.deepEqual(Object.keys(notes[0]), notesHeaders)
  assert.deepEqual(Object.keys(sessions[0]), sessionsHeaders)
  assert.deepEqual(notes.map(row => row['Facilitator ID']), ['reviewer-a', 'reviewer-b'])
  assert.deepEqual(sessions.map(row => row['Facilitator ID']), ['reviewer-a', 'reviewer-b'])
  assert.equal(notes[0]['Timestamp (seconds)'], 12.345)
  assert.equal(notes[0]['Original note text'], note.text)
  assert.equal(notes[0]['Created at'], note.createdAt)
  assert.equal(notes[0]['Updated at'], note.updatedAt)
  const summary = XLSX.utils.sheet_to_json(book.Sheets.Summary, { header: 1 })
  assert.equal(summary.find(row => row[0] === 'Number of facilitators')[1], 2)
  assert.deepEqual(summary.slice(8), [['SYNTHETIC-001', 'reviewer-a', 1], ['SYNTHETIC-001', 'reviewer-b', 1]])
})

test('zero-note sessions remain in Sessions and Summary', () => {
  const book = roundTrip([session('reviewer-a')])
  assert.equal(XLSX.utils.sheet_to_json(book.Sheets.Notes).length, 0)
  assert.equal(XLSX.utils.sheet_to_json(book.Sheets.Sessions)[0]['Number of notes'], 0)
  const summary = XLSX.utils.sheet_to_json(book.Sheets.Summary, { header: 1 })
  assert.deepEqual(summary[8], ['SYNTHETIC-001', 'reviewer-a', 0])
})

test('formula-like free text stays literal, including duplicate timestamps', () => {
  const texts = ['=1+1', '+SUM(A1:A2)', '-1+2', '@example', 'Line one\nLine two — unchanged']
  const book = roundTrip([session('reviewer-a', texts.map((text, i) => ({ id: `note-${i}`, timestampSeconds: 5.125, text })))])
  const rows = XLSX.utils.sheet_to_json(book.Sheets.Notes)
  assert.deepEqual(rows.map(row => row['Original note text']), texts)
  assert.equal(rows.length, texts.length)
  texts.forEach((text, i) => {
    const cell = book.Sheets.Notes[`G${i + 2}`]
    assert.equal(cell.t, 's')
    assert.equal(cell.f, undefined)
    assert.equal(cell.v, text)
  })
})
