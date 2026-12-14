import test from 'node:test'
import assert from 'node:assert/strict'
import { previewStorageKey, readPreviewSession } from '../src/lib/previewSession.js'

const recording = { id: 'demo-recording-001', recording_code: 'TA-DEMO-001' }
const reviewer = 'preview-facilitator'
const validSession = {
  id: 'synthetic-session', recordingId: recording.id, recordingCode: recording.recording_code,
  facilitatorId: reviewer, status: 'draft', videoFilename: 'synthetic.webm',
  createdAt: null, serverUpdatedAt: null,
  notes: [
    { id: 'note-a', timestampSeconds: 12.345, text: '  Original text\nwith whitespace.  ' },
    { id: 'note-b', timestampSeconds: 12.345, text: 'A distinct observation at the same moment.' },
  ],
}

function read(raw) {
  let writes = 0
  const storage = {
    getItem(key) { assert.equal(key, previewStorageKey(recording.id)); return raw },
    setItem() { writes++ },
    removeItem() { writes++ },
  }
  try {
    return readPreviewSession(storage, recording, reviewer)
  } finally {
    assert.equal(writes, 0, 'Reading or rejecting a saved preview must never change storage')
  }
}

test('existing valid previews preserve IDs, timestamp precision and original free text', () => {
  assert.deepEqual(read(JSON.stringify(validSession)), validSession)
  assert.deepEqual(read(JSON.stringify({ ...validSession, status: 'completed', notes: [] })), { ...validSession, status: 'completed', notes: [] })
  assert.equal(read(null), null)
})

test('malformed and incompatible previews are rejected without writing or removing data', () => {
  for (const raw of ['', '{broken', 'null', '[]', 'false', '123', '{}']) {
    assert.throws(() => read(raw))
  }
  const invalid = [
    { ...validSession, recordingId: 'another-recording' },
    { ...validSession, recordingCode: 'ANOTHER-RECORDING' },
    { ...validSession, facilitatorId: 'another-reviewer' },
    { ...validSession, status: 'unsupported' },
    { ...validSession, notes: {} },
    { ...validSession, notes: [null] },
    { ...validSession, notes: [{ id: 'note-a', text: 'Text', timestampSeconds: -1 }] },
    { ...validSession, notes: [{ id: 'note-a', text: 'Text', timestampSeconds: null }] },
    { ...validSession, notes: [{ id: 'note-a', text: {}, timestampSeconds: 0 }] },
    { ...validSession, notes: [validSession.notes[0], validSession.notes[0]] },
  ]
  for (const session of invalid) assert.throws(() => read(JSON.stringify(session)), /unsupported format/)
})

test('browser storage access failures have a recoverable message', () => {
  assert.throws(() => readPreviewSession({ getItem() { throw new Error('Access denied') } }, recording, reviewer), /Browser storage is unavailable/)
})
