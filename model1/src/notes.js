import * as XLSX from 'xlsx'

// columns written by the app's researcher export (src/lib/annotationData.js)
const EXPORT_COLUMNS = ['Recording ID', 'Facilitator ID', 'Session status', 'Note ID', 'Timestamp (seconds)', 'Original note text']

// the one note shape model 1 works with. only these fields are kept,
// so extra fields such as test answers never reach the model
export function toNote(row) {
  return {
    note_id: String(row.note_id),
    recording_id: String(row.recording_id),
    facilitator_id: String(row.facilitator_id),
    session_status: String(row.session_status || 'completed').toLowerCase(),
    timestamp_seconds: Number(row.timestamp_seconds),
    text: String(row.text ?? '').trim(),
  }
}

// reads the Notes sheet of the app's researcher export
export function notesFromExportBook(book) {
  const sheet = book.Sheets.Notes
  if (!sheet) throw new Error('Annotation workbook has no "Notes" sheet. Use the researcher export from the app.')
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' })
  const missing = rows.length ? EXPORT_COLUMNS.filter((column) => !(column in rows[0])) : []
  if (missing.length) throw new Error(`Notes sheet is missing columns: ${missing.join(', ')}`)
  return rows.map((row) => toNote({
    note_id: row['Note ID'],
    recording_id: row['Recording ID'],
    facilitator_id: row['Facilitator ID'],
    session_status: row['Session status'],
    timestamp_seconds: row['Timestamp (seconds)'],
    text: row['Original note text'],
  }))
}

// json is either a list of notes or { notes: [...] } using the snake_case field names
export function notesFromJson(text) {
  const data = JSON.parse(text)
  const list = Array.isArray(data) ? data : data.notes
  if (!Array.isArray(list)) throw new Error('Annotation JSON must be a list of notes or { "notes": [...] }')
  return list.map(toNote)
}

// the app's own sessions (as the review page loads them) turned into model 1 notes
export function notesFromSessions(sessions) {
  return sessions.flatMap((session) => (session.notes || []).map((note) => toNote({
    note_id: note.id,
    recording_id: session.recordingCode,
    facilitator_id: session.facilitatorId,
    session_status: session.status,
    timestamp_seconds: note.timestampSeconds,
    text: note.text,
  })))
}

// the fake sample (model1/sample-data/fake_annotations.json) turned into model 1 notes.
// toNote keeps only the note fields, so the expected answers never reach the model
export function notesFromSample(sample) {
  return sample.sessions.flatMap((session) => session.notes.map((note) => toNote({
    note_id: note.id,
    recording_id: session.recording,
    facilitator_id: session.facilitator,
    session_status: session.status,
    timestamp_seconds: note.t,
    text: note.text,
  })))
}

// checks the notes and drops empty ones and draft sessions unless asked not to
export function prepareNotes(all, { includeDrafts = false } = {}) {
  const problems = []
  all.forEach((note, i) => {
    if (!note.note_id || note.note_id === 'undefined') problems.push(`row ${i + 1}: missing note id`)
    if (!Number.isFinite(note.timestamp_seconds)) problems.push(`row ${i + 1}: timestamp is not a number`)
  })
  if (problems.length) throw new Error(`Annotation file has problems:\n${problems.slice(0, 10).join('\n')}`)

  const ids = new Set()
  for (const note of all) {
    if (ids.has(note.note_id)) throw new Error(`Duplicate note id: ${note.note_id}`)
    ids.add(note.note_id)
  }

  return {
    notes: all.filter((note) => note.text && (includeDrafts || note.session_status === 'completed')),
    skipped: {
      drafts: includeDrafts ? 0 : all.filter((note) => note.text && note.session_status !== 'completed').length,
      empty: all.filter((note) => !note.text).length,
    },
  }
}
