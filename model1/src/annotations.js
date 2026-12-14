import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import * as XLSX from 'xlsx'
import { sha256 } from './workbook.js'

// columns written by the app's researcher export (src/lib/annotationData.js)
const EXPORT_COLUMNS = ['Recording ID', 'Facilitator ID', 'Session status', 'Note ID', 'Timestamp (seconds)', 'Original note text']

function toNote(row) {
  return {
    note_id: String(row.note_id),
    recording_id: String(row.recording_id),
    facilitator_id: String(row.facilitator_id),
    session_status: String(row.session_status || 'completed').toLowerCase(),
    timestamp_seconds: Number(row.timestamp_seconds),
    text: String(row.text ?? '').trim(),
  }
}

function fromExportWorkbook(buffer) {
  const book = XLSX.read(buffer, { type: 'buffer' })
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

// json input is either a list of notes or { notes: [...] } using the snake_case field names.
// only the known fields are kept, so extra fields such as test answers never reach the model
function fromJson(buffer) {
  const data = JSON.parse(buffer.toString('utf8'))
  const list = Array.isArray(data) ? data : data.notes
  if (!Array.isArray(list)) throw new Error('Annotation JSON must be a list of notes or { "notes": [...] }')
  return list.map(toNote)
}

// loads facilitator annotations (input 2) and drops draft sessions unless asked not to
export function loadAnnotations(path, { includeDrafts = false } = {}) {
  const buffer = readFileSync(path)
  const all = extname(path).toLowerCase() === '.json' ? fromJson(buffer) : fromExportWorkbook(buffer)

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

  const notes = all.filter((note) => note.text && (includeDrafts || note.session_status === 'completed'))
  return {
    notes,
    skipped: {
      drafts: includeDrafts ? 0 : all.filter((note) => note.text && note.session_status !== 'completed').length,
      empty: all.filter((note) => !note.text).length,
    },
    source: { file: path, sha256: sha256(buffer) },
  }
}
