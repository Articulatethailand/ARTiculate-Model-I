import test from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { combineContext, contextTemplate, parseContextWorkbook, validateContextFeatures } from '../src/signalDiscovery/optionalContext.js'
import { taggingSystemPrompt, groupingSystemPrompt, signalSystemPrompt } from '../model1/src/prompts.js'

const feature = { category: 'Customer awareness', name: 'Recognises confusion', behaviour: 'Acknowledges when the customer says they are confused', example: 'Shall I explain that again?' }
function workbook(rows) {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Features')
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' })
}

test('template imports filled rows and assigns simple IDs without requiring an ID column', () => {
  const book = XLSX.read(contextTemplate(), { type: 'array' })
  const exampleRows = XLSX.utils.sheet_to_json(book.Sheets.Example, { header: 1 })
  assert.equal(exampleRows[1][0], 'Customer awareness')
  assert.equal(exampleRows[1][1], 'Recognises confusion')
  XLSX.utils.sheet_add_aoa(book.Sheets.Features, [[feature.category, feature.name, feature.behaviour, feature.example], ['Listening', 'Checks understanding', 'Asks the customer to explain']], { origin: 'A2' })
  const rows = parseContextWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, 'F001')
  assert.equal(rows[0].behaviour, feature.behaviour)
  assert.equal(rows[1].id, 'F002')
  assert.equal(rows[1].example, '')
})

test('rejects incomplete, empty and invalid templates', () => {
  assert.throws(() => parseContextWorkbook(contextTemplate()), /at least one/)
  assert.throws(() => parseContextWorkbook(workbook([['Category', 'Feature name', 'Observable behaviour'], ['Listening', '', 'Asks']])), /Row 2/)
  assert.throws(() => parseContextWorkbook(workbook([['Name'], ['Anything']])), /Missing column/)
  assert.throws(() => validateContextFeatures(Array.from({ length: 1000 }, () => feature)), /999/)
})

test('optional features extend the master and incompatible IDs are rejected', () => {
  const master = { label: 'master', sha256: 'masterhash', features: [{ id: 'G001', name: 'General' }], competencies: [] }
  const context = { id: 'id1', name: 'Awareness', features: [feature] }
  const result = combineContext(master, context)
  assert.deepEqual(result.features.map((f) => f.id), ['G001', 'F001'])
  assert.equal(master.features.length, 1)
  assert.match(taggingSystemPrompt(result), /F001 \[Customer awareness\] Recognises confusion/)
  assert.deepEqual(result.optional_context, { id: 'id1', name: 'Awareness' })
  assert.throws(() => combineContext({ ...master, features: [{ id: 'F001' }] }, context), /F-series/)
  assert.equal(combineContext(master, null), master)
})


test('a context-only run excludes master features, competencies and finance-specific instructions', () => {
  const master = { label: 'master', features: [{ id: 'G001' }], competencies: [{ name: 'Insurance' }] }
  const context = { id: 'study', name: 'Custom', features: [feature] }
  const custom = combineContext(master, context, { includeMaster: false })
  assert.deepEqual(custom.features.map((f) => f.id), ['F001'])
  assert.deepEqual(custom.competencies, [])
  assert.equal(custom.includes_master, false)
  for (const prompt of [taggingSystemPrompt(custom), groupingSystemPrompt(custom, 1), signalSystemPrompt(custom)]) {
    assert.doesNotMatch(prompt, /financial|insurance|ARTiculate Thailand|G005|I010/i)
  }
  assert.match(taggingSystemPrompt(custom), /F001 \[Customer awareness\] Recognises confusion/)
  assert.throws(() => combineContext(master, null, { includeMaster: false }), /Select an imported context/)
})
