export function previewStorageKey(recordingId) {
  return `articulate-preview-session-${recordingId}`
}

const isText = value => typeof value === 'string' && value.length > 0
const isOptionalText = value => value == null || typeof value === 'string'

export function readPreviewSession(storage, recording, facilitatorId) {
  let raw
  try {
    raw = storage.getItem(previewStorageKey(recording.id))
  } catch {
    throw new Error('Browser storage is unavailable. Check browser settings, then retry.')
  }
  if (raw === null) return null

  let session
  try {
    session = JSON.parse(raw)
  } catch {
    throw new Error('The saved local preview is not readable. Retry or explicitly reset this recording’s preview.')
  }

  const validSession = session && !Array.isArray(session)
    && isText(session.id)
    && session.recordingId === recording.id
    && session.recordingCode === recording.recording_code
    && session.facilitatorId === facilitatorId
    && ['draft', 'completed'].includes(session.status)
    && isOptionalText(session.videoFilename)
    && isOptionalText(session.createdAt)
    && isOptionalText(session.serverUpdatedAt)
    && Array.isArray(session.notes)
    && session.notes.every(note => note && isText(note.id)
      && typeof note.timestampSeconds === 'number'
      && Number.isFinite(note.timestampSeconds) && note.timestampSeconds >= 0
      && typeof note.text === 'string'
      && isOptionalText(note.createdAt) && isOptionalText(note.updatedAt))
    && new Set(session.notes.map(note => note.id)).size === session.notes.length

  if (!validSession) {
    throw new Error('The saved local preview does not match this session or has an unsupported format.')
  }
  return session
}
