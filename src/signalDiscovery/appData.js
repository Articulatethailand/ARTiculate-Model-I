// loads the saved sessions and notes the same way the review page does,
// from supabase for researchers or from this browser in local preview
import { supabase } from '../lib/supabaseClient'
import { readPreviewSession } from '../lib/previewSession'
import { sortNotes } from '../lib/annotationData'

const DEMO_RECORDINGS = [
  { id: 'demo-recording-001', recording_code: 'TA-DEMO-001' },
  { id: 'demo-recording-002', recording_code: 'TA-DEMO-002' },
]
const PREVIEW_RECORDINGS_KEY = 'articulate-preview-recordings'

function previewRecordings(storage) {
  let saved = []
  try {
    saved = JSON.parse(storage.getItem(PREVIEW_RECORDINGS_KEY) || '[]')
  } catch {
    saved = []
  }
  return [...DEMO_RECORDINGS, ...(Array.isArray(saved) ? saved : [])]
}

export function loadPreviewSessions(storage = window.localStorage) {
  return previewRecordings(storage).flatMap((recording) => {
    try {
      const session = readPreviewSession(storage, recording, 'preview-facilitator')
      return session ? [{ ...session, facilitatorLabel: 'Preview facilitator' }] : []
    } catch {
      return []
    }
  })
}

async function loadSupabaseSessions() {
  const [sessionResult, noteResult, recordingResult, profileResult] = await Promise.all([
    supabase.from('annotation_sessions').select('id,recording_id,facilitator_id,status,created_at,updated_at'),
    supabase.from('notes').select('id,session_id,timestamp_seconds,note_text,created_at,updated_at').order('timestamp_seconds').order('created_at'),
    supabase.from('recordings').select('id,recording_code'),
    supabase.from('profiles').select('id,email,display_name'),
  ])
  const failure = sessionResult.error || noteResult.error || recordingResult.error || profileResult.error
  if (failure) throw new Error(failure.message)

  const recordingsById = Object.fromEntries((recordingResult.data || []).map((recording) => [recording.id, recording]))
  const profilesById = Object.fromEntries((profileResult.data || []).map((profile) => [profile.id, profile]))
  const notesBySession = {}
  for (const note of noteResult.data || []) {
    if (!notesBySession[note.session_id]) notesBySession[note.session_id] = []
    notesBySession[note.session_id].push({ id: note.id, timestampSeconds: Number(note.timestamp_seconds), text: note.note_text || '' })
  }
  return (sessionResult.data || []).map((row) => ({
    id: row.id,
    recordingCode: recordingsById[row.recording_id]?.recording_code || row.recording_id,
    facilitatorId: row.facilitator_id,
    facilitatorLabel: profilesById[row.facilitator_id]?.display_name || profilesById[row.facilitator_id]?.email || row.facilitator_id,
    status: row.status,
    notes: sortNotes(notesBySession[row.id] || []),
  }))
}

export async function loadAppSessions({ previewMode }) {
  return previewMode ? loadPreviewSessions() : loadSupabaseSessions()
}
