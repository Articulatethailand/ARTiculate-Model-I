// Invented sample data for the user-guide screenshots.
// Every name, email, recording and note here is fake. Nothing is read from or
// written to a real database.

export const IDS = {
  researcher: '7d1e5c2a-1b3f-4a8e-9c61-2f0d8b7a4e11',
  admin: 'a2c94f60-5d7e-4b19-8e3a-6f1b0c9d2e22',
  sam: 'c51f2e8d-3a6b-4c7d-9e0f-1a2b3c4d5e33',
  lina: 'e8a7b6c5-d4e3-4f21-8a9b-0c1d2e3f4a44',
  aisha: '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c55',
  tom: '2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d66',
  grace: '3d4e5f60-7182-4c9d-8e1f-2a3b4c5d6e77',
}

const person = (id, display_name, email, role, created_at) => ({ id, display_name, email, role, created_at })

export const PEOPLE = [
  person(IDS.researcher, 'Maya Chen', 'maya.sample@example.test', 'researcher', '2026-12-01T09:00:00Z'),
  person(IDS.admin, 'Daniel Ortiz', 'daniel.sample@example.test', 'admin', '2026-12-01T09:05:00Z'),
  person(IDS.aisha, 'Aisha Rahman', 'aisha.sample@example.test', 'expert_facilitator', '2026-12-03T10:00:00Z'),
  person(IDS.tom, 'Tom Becker', 'tom.sample@example.test', 'expert_facilitator', '2026-12-03T11:00:00Z'),
  person(IDS.grace, 'Grace Okafor', 'grace.sample@example.test', 'expert_facilitator', '2026-12-04T09:30:00Z'),
  person(IDS.sam, 'Sam Lee', 'sam.sample@example.test', 'new_facilitator', '2026-12-10T08:45:00Z'),
  person(IDS.lina, 'Lina Park', 'lina.sample@example.test', 'new_facilitator', '2026-12-12T14:20:00Z'),
]

const recording = (id, recording_code, display_name, video) => ({
  id, recording_code, display_name, external_video_url: `https://youtu.be/${video}`, storage_path: null,
  original_filename: '', video_duration_seconds: 412, video_status: 'ready', upload_error: null, uploaded_at: '2026-12-05T09:00:00Z',
})

export const RECORDINGS = [
  recording('rec-0001', 'TA-SAMPLE-001', 'Home insurance review (sample)', 'sampleVid01'),
  recording('rec-0002', 'TA-SAMPLE-002', 'Retirement savings chat (sample)', 'sampleVid02'),
  recording('rec-0003', 'TA-SAMPLE-003', 'Mortgage renewal (sample)', 'sampleVid03'),
]

let noteCounter = 0
const notes = (sessionId, items) => items.map(([seconds, text]) => {
  noteCounter += 1
  const id = `5a0b${String(noteCounter).padStart(4, '0')}-0000-4000-8000-0000000000${String(noteCounter).padStart(2, '0')}`
  return { id, session_id: sessionId, timestamp_seconds: seconds, note_text: text, created_at: '2026-12-06T10:00:00Z', updated_at: '2026-12-06T10:00:00Z' }
})

const session = (id, recording_id, facilitator_id, status, updated_at) => ({ id, recording_id, facilitator_id, status, video_filename: '', created_at: '2026-12-06T09:30:00Z', updated_at })

export const SESSIONS = [
  session('ses-0001', 'rec-0001', IDS.aisha, 'completed', '2026-12-06T10:42:00Z'),
  session('ses-0002', 'rec-0001', IDS.tom, 'completed', '2026-12-07T15:10:00Z'),
  session('ses-0003', 'rec-0002', IDS.aisha, 'draft', '2026-12-08T11:05:00Z'),
  session('ses-0004', 'rec-0002', IDS.grace, 'completed', '2026-12-09T16:25:00Z'),
]

export const NOTES = [
  ...notes('ses-0001', [
    [34, 'Asked what the customer wanted the cover to protect before talking about any policy.'],
    [96, 'Repeated the customer’s worry about flood damage back to her in her own words.'],
    [171, 'Explained the excess in plain language with a quick example.'],
    [248, 'Talked over the customer when she started to ask about the monthly cost.'],
    [365, 'Summarised what the customer needs and asked if the summary was right.'],
  ]),
  ...notes('ses-0002', [
    [41, 'Good open question about the customer’s home and who lives there.'],
    [102, 'Reflected the flood concern back clearly, customer looked relieved.'],
    [255, 'Interrupted the customer once; she had to repeat her question.'],
    [388, 'Gave her time to think and said there was no rush to decide today.'],
  ]),
  ...notes('ses-0003', [
    [58, 'Asked when the customer plans to stop working.'],
    [140, 'Used the term “drawdown” without explaining it.'],
  ]),
  ...notes('ses-0004', [
    [63, 'Asked who depends on the customer’s income before discussing products.'],
    [150, 'Used the term “drawdown” without explaining it; customer looked unsure.'],
    [302, 'Checked the customer understood the fees before moving on.'],
  ]),
]

// A checklist (rubric) of yes/no signals, as Signal Discovery would publish it.
export const RUBRIC = {
  id: 'rubric-0001',
  name: 'rubric_sample_5e2a91c4_2026-12-18',
  version: 'm1-sample-run-5e2a91c4b7d0e1f2a3b4c5d6',
  created_at: '2026-12-18T09:00:00Z',
  components: [
    { id: 'S01', label: 'Asks what the customer wants to achieve before suggesting a product', max: 1, category: 'Needs Discovery' },
    { id: 'S02', label: 'Asks who else is affected by the decision', max: 1, category: 'Needs Discovery' },
    { id: 'S03', label: 'Checks the customer’s budget before comparing options', max: 1, category: 'Needs Discovery' },
    { id: 'S04', label: 'Restates the customer’s concern in their own words', max: 1, category: 'Active Listening' },
    { id: 'S05', label: 'Summarises the customer’s needs and checks the summary is right', max: 1, category: 'Active Listening' },
    { id: 'S06', label: 'Explains costs and fees in plain language', max: 1, category: 'Clear Explanation' },
    { id: 'S07', label: 'Checks the customer understood before moving on', max: 1, category: 'Clear Explanation' },
    { id: 'S08', label: 'Gives the customer time to decide without pressure', max: 1, category: 'Customer Autonomy' },
  ],
}

const scores = (values) => Object.fromEntries(values.map((value, index) => [`S0${index + 1}`, value]))
const assessment = (id, facilitator_id, type, values, created_at) => {
  const s = scores(values)
  const total = values.reduce((a, b) => a + b, 0)
  return { id, recording_id: 'rec-0001', rubric_id: RUBRIC.id, facilitator_id, scores: s, total_score: total, max_score: values.length, assessment_type: type, type_source: 'at_submission', created_at }
}

export const ASSESSMENTS = [
  assessment('asm-0001', IDS.aisha, 'expert', [1, 1, 0, 1, 1, 1, 0, 1], '2026-12-18T10:00:00Z'),
  assessment('asm-0002', IDS.tom, 'expert', [1, 0, 0, 1, 1, 1, 1, 1], '2026-12-18T10:20:00Z'),
  assessment('asm-0003', IDS.grace, 'expert', [1, 1, 0, 1, 1, 0, 1, 1], '2026-12-18T10:40:00Z'),
  assessment('asm-0004', IDS.sam, 'new', [1, 1, 1, 1, 0, 1, 0, 1], '2026-12-18T11:00:00Z'),
  assessment('asm-0005', IDS.lina, 'new', [0, 0, 1, 1, 0, 0, 0, 1], '2026-12-18T11:30:00Z'),
]

export function database({ recordings = RECORDINGS, sessions = SESSIONS, notes: noteRows = NOTES, rubrics = [RUBRIC], assessments = ASSESSMENTS } = {}) {
  return {
    profiles: PEOPLE.map((row) => ({ ...row })),
    recordings: recordings.map((row) => ({ ...row })),
    annotation_sessions: sessions.map((row) => ({ ...row })),
    notes: noteRows.map((row) => ({ ...row })),
    scoring_rubrics: rubrics.map((row) => ({ ...row })),
    rubric_assessments: assessments.map((row) => ({ ...row })),
    model2_usage: [],
    model2_review_decisions: [],
    signal_discovery_contexts: [],
  }
}
