import test from 'node:test'
import assert from 'node:assert/strict'
import { applyReviewEdits, suggestedFeatures } from '../model1/src/reviewEdits.js'
import { findReviewItems } from '../model1/src/review.js'
import { countFeatures } from '../model1/src/counting.js'

const catalogue = {
  features: [
    { id: 'G005', name: 'Elicit priorities', behaviour: 'Asks what matters most', category: 'Discovery', competency_ids: [], lg_ids: [] },
    { id: 'G010', name: 'Simple reflection', behaviour: 'Restates the meaning', category: 'Listening', competency_ids: [], lg_ids: [] },
    { id: 'G020', name: 'Name the concern', behaviour: 'Names the stated concern', category: 'Listening', competency_ids: [], lg_ids: [] },
    { id: 'G040', name: 'Check understanding', behaviour: 'Asks for an explanation in own words', category: 'Information', competency_ids: [], lg_ids: [] },
    { id: 'I032', name: 'Check product understanding', behaviour: 'Asks to explain a product feature', category: 'Insurance', linked_general_id: 'G040', competency_ids: [], lg_ids: [] },
  ],
}
const features = new Map(catalogue.features.map((feature) => [feature.id, feature]))

function tag(noteId, found, extra = {}) {
  return { note_id: noteId, recording_id: 'TA-1', facilitator_id: `fac-${noteId}`, timestamp_seconds: 10, features: found, new_behaviour: '', relevant: true, ...extra }
}
const unsure = (id, doubt) => ({ feature_id: id, evidence: 'asked her to say it back', evidence_verified: true, occurrence: 'present', facilitator_view: 'positive', confidence: 'medium', doubt })

test('suggestions come from possible matches, features named in the doubt and the linked workbook feature', () => {
  const result = tag('n1', [unsure('G040', 'Could be G020 or the insurance version.')], { possible_features: [{ feature_id: 'G010', evidence: 'x', doubt: 'maybe', requires_review: false }] })
  assert.deepEqual(suggestedFeatures(result.features[0], result, features), ['G010', 'G020', 'I032'])
  const industry = tag('n2', [unsure('I032', '')])
  assert.deepEqual(suggestedFeatures(industry.features[0], industry, features), ['G040'])
  // a feature already on the note can be suggested, choosing it merges the two
  const both = tag('n3', [unsure('G010', ''), unsure('G020', 'May be simple reflection (G010).')])
  assert.deepEqual(suggestedFeatures(both.features[1], both, features), ['G010'])
})

test('review decisions keep, change, remove and add features, ticked or not', () => {
  const tags = {
    n1: tag('n1', [unsure('G040', 'Could be I032.'), unsure('G010', 'Might be G020.')]),
    n2: tag('n2', [unsure('G005', 'Unclear.')], { possible_features: [{ feature_id: 'G020', evidence: 'cost worry', evidence_verified: true, doubt: 'maybe', requires_review: true }] }),
    n3: tag('n3', [], { new_behaviour: 'Speaks very fast.', new_behaviour_occurrence: 'present', new_behaviour_view: 'negative' }),
    n4: tag('n4', [unsure('G010', 'Not sure.')]),
    n5: { ...tag('n5', []), error: 'timed out' },
  }
  const edits = {
    n1: { features: { G040: 'change:I032', G010: 'remove' } },
    n2: { possible: { G020: 'count' } },
    n3: { new_behaviour: 'drop', added: ['G010'] },
    n4: { features: { G010: 'remove' } },
  }
  const notesById = new Map([['n3', { text: 'Spoke very fast, hard to follow.' }]])
  const { tags: out, changes } = applyReviewEdits(tags, { reviewedIds: ['n1', 'n2', 'n3', 'n5'], edits, features, notesById, at: '2026-12-15T00:00:00Z' })

  assert.deepEqual(out.n1.features.map((f) => f.feature_id), ['I032'])
  assert.deepEqual(out.n1.features[0].reviewed, { decision: 'changed', from: 'G040', model_confidence: 'medium', model_doubt: 'Could be I032.' })
  assert.deepEqual(out.n2.features.map((f) => [f.feature_id, f.reviewed.decision]), [['G005', 'kept'], ['G020', 'counted']])
  assert.equal(out.n2.possible_features.length, 0)
  assert.equal(out.n3.new_behaviour, '')
  assert.equal('new_behaviour_view' in out.n3, false)
  assert.deepEqual(out.n3.features.map((f) => [f.feature_id, f.evidence, f.reviewed.decision]), [['G010', 'Spoke very fast, hard to follow.', 'added']])
  // n4 was not ticked as reviewed, its decision is still used. n5 could not be read
  assert.deepEqual(out.n4.features, [])
  assert.equal(out.n4.reviewed.confirmed, false)
  assert.equal(out.n1.reviewed.confirmed, true)
  assert.equal(out.n5, tags.n5)
  assert.deepEqual(changes.map((c) => c.note_id), ['n1', 'n1', 'n2', 'n3', 'n3', 'n4'])
  assert.match(changes[0].change, /Changed G040 Check understanding to I032/)
  // the run that was reviewed keeps the model's own tags
  assert.equal(tags.n1.features[0].feature_id, 'G040')
})

test('two matches changed to the same feature become one', () => {
  const tags = { n1: tag('n1', [unsure('G010', ''), unsure('G020', '')]) }
  const { tags: out, changes } = applyReviewEdits(tags, { reviewedIds: ['n1'], edits: { n1: { features: { G020: 'change:G010' } } }, features })
  assert.deepEqual(out.n1.features.map((f) => f.feature_id), ['G010'])
  assert.match(changes[0].change, /Merged G020/)
})

test('reviewed notes are not flagged again and their decisions are what gets counted', () => {
  const quoteOff = { ...unsure('G010', ''), confidence: 'high', evidence: 'not in the note', evidence_verified: false }
  const tags = {
    n1: tag('n1', [unsure('G040', 'Could be I032.')]),
    n2: tag('n2', [quoteOff]),
    n3: tag('n3', [unsure('G005', 'Unclear.')]),
  }
  const before = findReviewItems(Object.values(tags), {}, features)
  assert.deepEqual(before.map((item) => item.note_id), ['n1', 'n2', 'n3'])

  const { tags: out } = applyReviewEdits(tags, { reviewedIds: ['n1', 'n2'], edits: { n1: { features: { G040: 'change:I032' } } }, features })
  const after = findReviewItems(Object.values(out), {}, features)
  assert.deepEqual(after.map((item) => item.note_id), ['n3'])

  const counted = countFeatures(Object.values(out), catalogue)
  assert.deepEqual(counted.items.map((item) => item.key).sort(), ['G005', 'G010', 'I032'])
  // the kept tag counts even though the model's quote was not found in the note
  assert.equal(counted.totals.unverified_tags, 0)
})

test('on a note not ticked as reviewed, only the matches a person decided are settled', () => {
  const tags = { n1: tag('n1', [unsure('G040', 'Could be I032.'), unsure('G010', 'Might be G020.')], { new_behaviour: 'Draws a timeline.' }) }
  const { tags: out, changes } = applyReviewEdits(tags, { reviewedIds: [], edits: { n1: { features: { G040: 'change:I032' } } }, features })
  assert.equal(changes.length, 1)
  assert.equal(out.n1.features[1].reviewed, undefined)
  const reasons = findReviewItems(Object.values(out), {}, features)[0].reasons
  // the changed match is settled, the untouched one and the new behaviour are still flagged
  assert.deepEqual(reasons.map((reason) => [reason.kind, reason.feature_id || null]), [['doubt', 'G010'], ['new', null]])
  // ticking the note confirms the rest
  const ticked = applyReviewEdits(tags, { reviewedIds: ['n1'], edits: { n1: { features: { G040: 'change:I032' } } }, features }).tags
  assert.equal(findReviewItems(Object.values(ticked), {}, features).length, 0)
})
