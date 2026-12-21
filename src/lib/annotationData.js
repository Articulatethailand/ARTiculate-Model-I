import * as XLSX from 'xlsx'

const SESSION_STATUS_LABELS = { draft: 'Draft', completed: 'Completed' }

function formatTime(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return '00:00'
  const rounded = Math.floor(Number(seconds))
  const minutes = Math.floor(rounded / 60)
  const remainder = rounded % 60
  const hours = Math.floor(minutes / 60)
  const minutePart = hours > 0 ? minutes % 60 : minutes
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutePart).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${String(minutePart).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function sortNotes(notes = []) {
  return [...notes].sort((a, b) => Number(a.timestampSeconds) - Number(b.timestampSeconds) || String(a.id).localeCompare(String(b.id)))
}

// Newest note first: by when it was written, then by video time.
function sortNotesNewestFirst(notes = []) {
  return [...notes].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || Number(b.timestampSeconds) - Number(a.timestampSeconds) || String(a.id).localeCompare(String(b.id)))
}

function buildWorkbook(sourceSessions) {
  const sessions = sourceSessions.map((session) => ({
    'Recording ID': session.recordingCode,
    'Facilitator ID': session.facilitatorId,
    'Session status': SESSION_STATUS_LABELS[session.status] || session.status,
    'Video filename': session.videoFilename || '',
    'Number of notes': session.notes.length,
    'Created at': session.createdAt || '',
    'Updated at': session.serverUpdatedAt || '',
  }))
  const notes = sourceSessions.flatMap((session) => sortNotes(session.notes).map((note) => ({
    'Recording ID': session.recordingCode,
    'Facilitator ID': session.facilitatorId,
    'Session status': SESSION_STATUS_LABELS[session.status] || session.status,
    'Note ID': note.id,
    'Timestamp (seconds)': Number(note.timestampSeconds),
    Timestamp: formatTime(note.timestampSeconds),
    'Original note text': note.text || '',
    'Video filename': session.videoFilename || '',
    'Created at': note.createdAt || '',
    'Updated at': note.updatedAt || '',
  })))
  const counts = {}
  sourceSessions.forEach((session) => {
    const key = `${session.recordingCode}::${session.facilitatorId}`
    counts[key] = { recording: session.recordingCode, facilitator: session.facilitatorId, count: 0 }
  })
  notes.forEach((note) => {
    const key = `${note['Recording ID']}::${note['Facilitator ID']}`
    if (counts[key]) counts[key].count += 1
  })
  const summary = [
    ['Metric', 'Value'],
    ['Number of recordings', new Set(sourceSessions.map((session) => session.recordingCode)).size],
    ['Number of facilitators', new Set(sourceSessions.map((session) => session.facilitatorId)).size],
    ['Number of sessions', sourceSessions.length],
    ['Number of notes', notes.length],
    [],
    ['Note counts by recording and facilitator'],
    ['Recording ID', 'Facilitator ID', 'Note count'],
    ...Object.values(counts).map((item) => [item.recording, item.facilitator, item.count]),
  ]

  const workbook = XLSX.utils.book_new()
  const notesSheet = XLSX.utils.json_to_sheet(notes)
  // Keep note text as explicit string cells, including values beginning with =, +, - or @.
  notes.forEach((note, index) => {
    const cell = notesSheet[`G${index + 2}`]
    if (cell) {
      cell.t = 's'
      cell.v = String(note['Original note text'] || '')
      delete cell.f
    }
  })
  XLSX.utils.book_append_sheet(workbook, notesSheet, 'Notes')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sessions), 'Sessions')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), 'Summary')
  return workbook
}

export { buildWorkbook, formatTime, sortNotes, sortNotesNewestFirst, SESSION_STATUS_LABELS }
