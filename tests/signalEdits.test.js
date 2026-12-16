import test from 'node:test'
import assert from 'node:assert/strict'
import { applySignalEdits, makeSignalEdit } from '../model1/src/signalEdits.js'
import { confirmSelection, lockedSelection } from '../model1/src/selection.js'

test('manual wording keeps its original, evidence and confirmed snapshot', () => {
  const source = { categories: [{ signals: [{ signal_id: 'SIG-1', signal: 'Asks about goals.', evidence_note_ids: ['n1'] }] }] }
  const edit = makeSignalEdit('Asks about goals.', '  Asks which goal matters most.  ', '2026-12-16T00:00:00Z')
  const applied = applySignalEdits(source, { 'SIG-1': edit })
  assert.deepEqual(applied.staleIds, [])
  const signal = applied.catalogue.categories[0].signals[0]
  assert.equal(signal.signal, 'Asks which goal matters most.')
  assert.equal(signal.manual_edit.original_signal, 'Asks about goals.')
  assert.deepEqual(signal.evidence_note_ids, ['n1'])
  const confirmed = confirmSelection(applied.catalogue, ['SIG-1'])
  signal.signal = 'Changed later'
  assert.equal(lockedSelection(confirmed).categories[0].signals[0].signal, 'Asks which goal matters most.')
  assert.equal(source.categories[0].signals[0].signal, 'Asks about goals.')
})

test('outdated, missing and invalid edits cannot silently change a signal', () => {
  const source = { categories: [{ signals: [{ signal_id: 'SIG-1', signal: 'A different signal.' }] }] }
  const edit = makeSignalEdit('Original signal.', 'My revision.', 'now')
  const result = applySignalEdits(source, { 'SIG-1': edit, missing: edit })
  assert.deepEqual(result.staleIds, ['SIG-1', 'missing'])
  assert.equal(result.catalogue.categories[0].signals[0].signal, 'A different signal.')
  assert.equal(makeSignalEdit('Original signal.', ' Original signal. '), null)
  assert.throws(() => makeSignalEdit('Original signal.', ' '), /Enter a signal/)
  assert.throws(() => makeSignalEdit('Original signal.', 'x'.repeat(501)), /500/)
})
