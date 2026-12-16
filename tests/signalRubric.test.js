import test from 'node:test'
import assert from 'node:assert/strict'
import { signalRubricFromSelection, sameSignalRubricSelection, isSignalRubric, rubricDisplayName, groupSignalComponents, signalGroupScore } from '../src/lib/signalRubric.js'
import { normalizeRubric } from '../src/lib/rubricScoring.js'
import { confirmSelection } from '../model1/src/selection.js'

test('signal groups keep all components and count checked signals by category', () => {
  const components = [
    { id: 'a', category: 'Listening', max: 1 },
    { id: 'b', category: 'Questioning', max: 1 },
    { id: 'c', category: 'Listening', max: 1 },
    { id: 'd', max: 1 },
  ]
  const groups = groupSignalComponents(components)
  assert.deepEqual(groups.map(g => [g.label, g.components.map(c => c.id)]), [
    ['Listening', ['a', 'c']], ['Questioning', ['b']], ['Other signals', ['d']],
  ])
  assert.deepEqual(signalGroupScore(groups[0], { a: 1, c: 0 }), { total: 1, max: 2 })
  assert.deepEqual(signalGroupScore(groups[2], {}), { total: 0, max: 1 })
})

const source = {
  data_status: 'Research data',
  categories: [
    { category: 'Listening', signals: [
      { signal_id: 'SIG-1', signal: 'Asks about the concern.', evidence_note_ids: ['private-note'], new_behaviours: ['Private note text'] },
      { signal_id: 'SIG-2', signal: 'Excluded signal.' },
    ] },
    { category: 'Questioning', signals: [{ signal_id: 'SIG-3', signal: 'Asks the main goal.' }] },
  ],
}

test('sent status compares only the actual Model 2 rubric content', () => {
  const ids = ['SIG-1', 'SIG-3']
  const sent = confirmSelection(source, ids).catalogue
  assert.equal(sameSignalRubricSelection(source, ids, sent), true)
  const changedNotes = structuredClone(source)
  changedNotes.categories[0].signals[0].evidence_note_ids = ['different-note']
  assert.equal(sameSignalRubricSelection(changedNotes, ids, sent), true)
  changedNotes.categories[0].signals[0].signal = 'Different wording'
  assert.equal(sameSignalRubricSelection(changedNotes, ids, sent), false)
  assert.equal(sameSignalRubricSelection(source, ['SIG-1'], sent), false)
  assert.equal(sameSignalRubricSelection(source, [], sent), false)
  assert.equal(sameSignalRubricSelection({ ...source, data_status: 'Synthetic sample' }, ids, sent), false)
})

test('confirmed signals become an idempotent, private binary rubric', async () => {
  const one = confirmSelection(source, ['SIG-1', 'SIG-3'], { confirmedAt: '2026-12-16T00:00:00Z' })
  const two = confirmSelection(source, ['SIG-1', 'SIG-3'], { confirmedAt: '2026-12-17T00:00:00Z' })
  const options = { createdAt: '2026-12-14T09:35:19.282Z' }
  const rubric = await signalRubricFromSelection(one.catalogue, 'run-1', options)
  assert.match(rubric.version, /^m1-run-1-[0-9a-f]{24}$/)
  assert.match(rubric.name, /^rubric_[0-9a-f]{8}_2026-12-14$/)
  assert.equal(rubricDisplayName(rubric), rubric.name)
  assert.deepEqual(rubric, await signalRubricFromSelection(two.catalogue, 'run-1', options))
  assert.deepEqual(rubric.components, [
    { id: 'SIG-1', label: 'Asks about the concern.', max: 1, category: 'Listening' },
    { id: 'SIG-3', label: 'Asks the main goal.', max: 1, category: 'Questioning' },
  ])
  assert.ok(isSignalRubric(rubric))
  assert.doesNotMatch(JSON.stringify(rubric), /private-note|Private note text|Excluded signal/)
  assert.deepEqual(normalizeRubric(rubric), rubric)
  const changed = structuredClone(one.catalogue)
  changed.categories[0].signals[0].signal = 'Asks which concern matters most.'
  assert.notEqual((await signalRubricFromSelection(changed, 'run-1', options)).name, rubric.name)
  assert.notEqual((await signalRubricFromSelection(one.catalogue, 'run-2', options)).version, rubric.version)
  assert.equal(isSignalRubric({ ...rubric, name: 'Communication signals' }), true)
})

test('sample rubrics are clearly labelled and invalid selections are rejected', async () => {
  const sample = { ...source, data_status: 'Synthetic sample notes. Not research findings.' }
  assert.match((await signalRubricFromSelection(sample, 'sample', { createdAt: '2026-12-14T00:00:00Z' })).name, /^rubric_sample_[0-9a-f]{8}_2026-12-14$/)
  await assert.rejects(signalRubricFromSelection(sample, 'sample', { createdAt: 'not a date' }), /run date/)
  await assert.rejects(signalRubricFromSelection({ categories: [] }, 'run'), /between 1 and 200/)
  await assert.rejects(signalRubricFromSelection(source, ''), /unavailable/)
  const tooMany = { categories: [{ signals: Array.from({ length: 201 }, (_, i) => ({ signal_id: `SIG-${i}`, signal: 'A signal' })) }] }
  await assert.rejects(signalRubricFromSelection(tooMany, 'run'), /between 1 and 200/)
  const duplicate = { categories: [{ signals: [{ signal_id: 'same', signal: 'A' }, { signal_id: 'same', signal: 'B' }] }] }
  await assert.rejects(signalRubricFromSelection(duplicate, 'run'), /unique/)
})
