import test from 'node:test'
import assert from 'node:assert/strict'
import { seedPreviewDemo, EXAMPLE_RUBRIC, PREVIEW_SCORING_KEY } from '../src/lib/previewDemoData.js'
import { readPreviewSession, previewStorageKey } from '../src/lib/previewSession.js'
import { compareAssessment, planUsage, totalScore } from '../src/lib/rubricScoring.js'

const recording = { id: 'demo-recording-001', recording_code: 'TA-DEMO-001' }
const now = '2026-12-16T00:00:00.000Z'
function storage() {
  const data = new Map()
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
}
const read = s => JSON.parse(s.getItem(PREVIEW_SCORING_KEY))

test('demo seeding supplies the shared example rubric, seven assessments and valid notes', () => {
  const s = storage(), fixture = seedPreviewDemo(s, recording, now), db = read(s)
  assert.deepEqual(db.rubrics[0], { ...EXAMPLE_RUBRIC, id: fixture.rubricId })
  assert.equal(db.assessments.length, 7)
  assert.equal(db.usage.length, 0)
  for (const row of db.assessments) {
    assert.equal(row.recording_id, recording.id)
    assert.equal(row.rubric_id, fixture.rubricId)
    const {total, max} = totalScore(db.rubrics[0], row.scores)
    assert.equal(row.total_score, total)
    assert.equal(row.max_score, max)
  }
  assert.equal(new Set(db.assessments.map(r => r.facilitator_id)).size, 7)
  assert.equal(Object.values(fixture.suggestedTypes).filter(t => t === 'expert').length, 5)
  assert.equal(Object.values(fixture.suggestedTypes).filter(t => t === 'new').length, 2)
  const session = readPreviewSession(s, recording, 'preview-facilitator')
  assert.equal(session.notes.length, 5)
  assert.equal(session.status, 'completed')
})

test('demo workflow produces distinct comparisons and prevents duplicate usage', () => {
  const s = storage(), fixture = seedPreviewDemo(s, recording, now), db = read(s)
  const experts = db.assessments.filter(r => fixture.suggestedTypes[r.id] === 'expert')
  const candidates = db.assessments.filter(r => fixture.suggestedTypes[r.id] === 'new')
  const benchmark = planUsage(db.assessments, db.usage, experts.map(r => r.id), 'benchmark')
  const evaluation = planUsage(db.assessments, benchmark, candidates.map(r => r.id), 'evaluation')
  assert.equal(evaluation.length, 2)
  for (const e of evaluation) assert.equal(e.expert_ids.length, 5)
  const a = compareAssessment(candidates[0], experts, db.rubrics[0])
  const b = compareAssessment(candidates[1], experts, db.rubrics[0])
  assert.deepEqual([a.score, a.expertPercent, a.agreement, a.status], [80, 88, 60, 'Pending validation'])
  assert.deepEqual([b.score, b.expertPercent, b.agreement, b.status], [70, 88, 20, 'Pending validation'])
  db.usage = [...benchmark, ...evaluation]
  s.setItem(PREVIEW_SCORING_KEY, JSON.stringify(db))
  assert.throws(() => planUsage(db.assessments, db.usage, [experts[0].id], 'benchmark'), /already been used/)
  seedPreviewDemo(s, recording)
  assert.deepEqual(read(s), db, 'reloading fixtures cannot reset or duplicate model usage')
})

test('existing notes, manual scores, and unrelated rubrics survive demo loads', () => {
  const s = storage(), notes = '{"existing":"leave unchanged"}'
  s.setItem(previewStorageKey(recording.id), notes)
  const fixture = seedPreviewDemo(s, recording, now)
  assert.equal(fixture.notesAdded, false)
  assert.equal(s.getItem(previewStorageKey(recording.id)), notes)
  const db = read(s)
  db.assessments[0].scores.C1 = 1
  db.assessments[0].total_score = 5
  db.rubrics.push({id:'other',name:'Manual',version:'1',components:[{id:'a',label:'A',max:5}]})
  db.assessments.push({id:'manual',recording_id:'demo-recording-002',rubric_id:'other',facilitator_id:'manual-person',scores:{a:4},total_score:4,max_score:5})
  s.setItem(PREVIEW_SCORING_KEY, JSON.stringify(db))
  seedPreviewDemo(s, recording)
  assert.deepEqual(read(s), db)
  assert.equal(s.getItem(previewStorageKey(recording.id)), notes)
})

test('demo seed refuses other recordings and conflicting rubric versions without writes', () => {
  const s = storage()
  assert.throws(() => seedPreviewDemo(s, {id:'other',recording_code:'OTHER'}), /only be loaded/)
  assert.equal(s.getItem(PREVIEW_SCORING_KEY), null)
  const db = {rubrics:[{...EXAMPLE_RUBRIC,id:'conflict',components:[{id:'C1',label:'Different',max:4}]}],assessments:[],usage:[]}
  s.setItem(PREVIEW_SCORING_KEY, JSON.stringify(db))
  assert.throws(() => seedPreviewDemo(s, recording), /different components/)
  assert.deepEqual(read(s), db)
  assert.equal(s.getItem(previewStorageKey(recording.id)), null)
})
