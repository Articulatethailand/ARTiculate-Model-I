import test from 'node:test'
import assert from 'node:assert/strict'
import XLSX from 'xlsx'
import { openScoreSheetPrint, scoreSheetData } from '../src/signalDiscovery/scoreSheet.js'
import { createScoreSheetWord } from '../src/signalDiscovery/scoreSheetWord.js'
import { createScoreSheetExcel } from '../src/signalDiscovery/scoreSheetExcel.js'
import { confirmSelection, confirmedSelection, lockedSelection } from '../model1/src/selection.js'

const catalogue = {
  review_status: 'pending_facilitator_review',
  provenance: { run_id: 'test-run' },
  categories: [
    { category_id: 'CAT-1', category: 'Listening', signals: [
      { signal_id: 'SIG-1', signal: 'Restates the customer’s concern.', importance_score: 5, evidence_observations: [{ note_text: 'Private original note' }] },
      { signal_id: 'SIG-2', signal: 'Excluded observation.', importance_score: 4 },
    ] },
    { category_id: 'CAT-2', category: 'Questions', signals: [{ signal_id: 'SIG-3', signal: 'Asks about the customer’s goals.' }] },
  ],
}

test('confirmation retains its locked snapshot even when the source changes', () => {
  const source = structuredClone(catalogue)
  const confirmed = confirmSelection(source, ['SIG-1', 'SIG-3'], { confirmedAt: '2026-12-15T00:00:00Z' })
  assert.equal(confirmed.catalogue.review_status, 'pending_facilitator_review')
  assert.equal(confirmed.catalogue.selection.selected_signals, 2)
  assert.deepEqual(confirmedSelection(catalogue, ['SIG-1', 'SIG-3'], confirmed), confirmed.catalogue)
  assert.equal(confirmedSelection(catalogue, ['SIG-1'], confirmed), null)
  assert.equal(confirmedSelection({ ...catalogue, categories: catalogue.categories.map((c) => ({ ...c, category: `${c.category} changed` })) }, ['SIG-1', 'SIG-3'], confirmed), null)
  source.categories[0].signals[0].evidence_observations[0].note_text = 'Changed later'
  assert.equal(lockedSelection(confirmed).categories[0].signals[0].evidence_observations[0].note_text, 'Private original note')
  assert.deepEqual(lockedSelection(confirmed), confirmed.catalogue)
  assert.equal(lockedSelection({ confirmed_at: 'today', catalogue: { categories: [{ signals: null }] } }), null)
  assert.throws(() => confirmSelection(catalogue, []), /at least one/)
})

test('score sheets include only selected signals without notes or suggested scores', () => {
  const sheet = scoreSheetData(catalogue, ['SIG-1', 'SIG-3'])
  assert.equal(sheet.signalCount, 2)
  assert.equal(sheet.reviewStatus, 'Pending review')
  assert.deepEqual(sheet.categories.map((category) => category.signals.map((signal) => signal.id)), [['SIG-1'], ['SIG-3']])
  assert.equal(JSON.stringify(sheet).includes('Private original note'), false)
  assert.equal(JSON.stringify(sheet).includes('importance_score'), false)
  assert.equal(catalogue.categories[0].signals.length, 2)
  assert.throws(() => scoreSheetData(catalogue, []), /Select at least one/)
  assert.equal(scoreSheetData({ ...catalogue, review_status: undefined }, ['SIG-1']).reviewStatus, 'Review status not recorded')
  assert.throws(() => openScoreSheetPrint(sheet, { open: () => null }), /pop-ups/)
})

test('editable Word document contains unchecked boxes for the selected signals', async () => {
  const sheet = scoreSheetData(catalogue, ['SIG-1', 'SIG-3'])
  sheet.categories[0].signals[0].text = 'Customer <concern> & ความต้องการ'
  const blob = await createScoreSheetWord(sheet)
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  const archive = XLSX.CFB.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' })
  const xml = archive.FileIndex.find((file) => file.name === 'document.xml').content.toString()
  assert.match(xml, /SIG-1/)
  assert.match(xml, /SIG-3/)
  assert.match(xml, /Comments \/ evidence/)
  assert.match(xml, /Observed/)
  assert.equal((xml.match(/<w14:checkbox>/g) || []).length, 2)
  assert.equal((xml.match(/<w14:checked w14:val="0"\/>/g) || []).length, 2)
  assert.doesNotMatch(xml, /Scoring scale:|<w:t[^>]*>Score<\/w:t>/)
  assert.match(xml, /Customer &lt;concern&gt; &amp; ความต้องการ/)
  assert.doesNotMatch(xml, /SIG-2|Excluded observation|Private original note/)
  assert.match(xml, /w:tblHeader/)
})

test('Excel checklist contains all confirmed signals and native unchecked checkbox cells', () => {
  const sheet = scoreSheetData(catalogue, ['SIG-1', 'SIG-3'])
  sheet.categories[0].signals[0].text = '=1+1'
  const bytes = createScoreSheetExcel(sheet)
  const workbook = XLSX.read(bytes, { type: 'array' })
  const data = workbook.Sheets['Signal checklist']
  assert.equal(data.C11.v, 'SIG-1')
  assert.equal(data.C12.v, 'SIG-3')
  assert.equal(data.D11.v, '=1+1')
  assert.equal(data.D11.f, undefined)
  assert.equal(data.E11.t, 'b')
  assert.equal(data.E11.v, false)
  assert.equal(data.E12.v, false)
  assert.equal(JSON.stringify(data).includes('Excluded observation'), false)
  assert.equal(JSON.stringify(data).includes('Private original note'), false)
  const zip = XLSX.CFB.read(new Uint8Array(bytes), { type: 'buffer' })
  const text = (name) => new TextDecoder().decode(XLSX.CFB.find(zip, name).content)
  assert.match(text('featurePropertyBag.xml'), /bag type="Checkbox"/)
  assert.match(text('styles.xml'), /xfpb:xfComplement/)
  assert.match(text('sheet1.xml'), /<c r="E11" s="1" t="b"><v>0<\/v><\/c>/)
  assert.match(text('workbook.xml.rels'), /relationships\/FeaturePropertyBag/)
})
