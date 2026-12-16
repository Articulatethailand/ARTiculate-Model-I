// Local browser fixtures for testing the recording and assessment screens.
// These never represent actual facilitator ratings or validated model outputs.
import { normalizeRubric, totalScore, validateScores } from './rubricScoring.js'
import { previewStorageKey } from './previewSession.js'

export const PREVIEW_SCORING_KEY = 'articulate-rubric-scoring-v17'
export const DEMO_RECORDING_CODE = 'TA-DEMO-001'
export const EXAMPLE_RUBRIC = {
  name: 'Trusted Advisor example',
  version: '1',
  components: [
    { id: 'C1', label: 'Understanding customer needs', max: 5 },
    { id: 'C2', label: 'Listening and responding', max: 5 },
  ],
}

const DEMO_SCORES = [
  ['DEMO-E1', 4, 4],
  ['DEMO-E2', 4, 5],
  ['DEMO-E3', 5, 4],
  ['DEMO-E4', 4, 4],
  ['DEMO-E5', 5, 5],
  ['DEMO-N1', 4, 4],
  ['DEMO-N2', 2, 5],
]

// Sample observations based on the repository's fictional annotation examples.
const DEMO_NOTES = [
  [35, 'Asked what the customer hoped the cover would do for her family before discussing products'],
  [95, 'Asked who depends on the customer’s income'],
  [160, 'Reflected the customer’s concern about keeping the monthly cost manageable'],
  [230, 'Asked what monthly amount would feel comfortable'],
  [410, 'Summarised the customer’s needs and checked that the summary was correct'],
]

export function seedPreviewDemo(storage, recording, now = new Date().toISOString()) {
  if (recording?.id !== 'demo-recording-001' || recording.recording_code !== DEMO_RECORDING_CODE) {
    throw new Error('Demo data can only be loaded for TA-DEMO-001')
  }

  const raw = storage.getItem(PREVIEW_SCORING_KEY)
  const db = raw === null ? { rubrics: [], assessments: [], usage: [] } : JSON.parse(raw)
  if (!db || !['rubrics', 'assessments', 'usage'].every(key => Array.isArray(db[key]))) {
    throw new Error('Saved preview scores have an unsupported format')
  }
  const template = normalizeRubric(EXAMPLE_RUBRIC)
  let rubric = db.rubrics.find(r => r.name === template.name && r.version === template.version)
  if (rubric) {
    if (JSON.stringify(normalizeRubric(rubric).components) !== JSON.stringify(template.components)) {
      throw new Error('The example rubric version already exists with different components')
    }
  } else {
    rubric = { ...template, id: crypto.randomUUID() }
    db.rubrics.push(rubric)
  }

  // Do not overwrite earlier scores or usage ledger entries, even on repeated loads.
  const suggestedTypes = {}
  for (const [facilitator_id, C1, C2] of DEMO_SCORES) {
    const type = facilitator_id.startsWith('DEMO-E') ? 'expert' : 'new'
    let assessment = db.assessments.find(r => r.recording_id === recording.id && r.rubric_id === rubric.id && r.facilitator_id === facilitator_id)
    if (!assessment) {
      const scores = validateScores(rubric, { C1, C2 })
      const { total, max } = totalScore(rubric, scores)
      assessment = {
        id: crypto.randomUUID(), recording_id: recording.id, facilitator_id,
        rubric_id: rubric.id, scores, total_score: total, max_score: max, assessment_type: type, type_source: 'synthetic_demo', created_at: now,
      }
      db.assessments.push(assessment)
    }
    // Older versions of this same synthetic fixture did not store the demo role.
    if (!assessment.assessment_type) { assessment.assessment_type = type; assessment.type_source = 'synthetic_demo' }
    suggestedTypes[assessment.id] = type
  }

  const noteKey = previewStorageKey(recording.id)
  const hasNotesSession = storage.getItem(noteKey) !== null
  // In local preview, Model 1 has one annotation session per recording.
  // Preserve that session (even if unreadable) rather than replacing anyone's work.
  const session = hasNotesSession ? null : {
    id: crypto.randomUUID(), recordingId: recording.id, recordingCode: recording.recording_code,
    facilitatorId: 'preview-facilitator', status: 'completed', videoFilename: '',
    createdAt: now, serverUpdatedAt: now,
    notes: DEMO_NOTES.map(([timestampSeconds, text]) => ({
      id: crypto.randomUUID(), timestampSeconds, text, createdAt: now, updatedAt: now,
    })),
  }
  storage.setItem(PREVIEW_SCORING_KEY, JSON.stringify(db))
  if (session) storage.setItem(noteKey, JSON.stringify(session))
  return { rubricId: rubric.id, notesAdded: !!session, suggestedTypes }
}
