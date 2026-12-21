import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import { buildCatalogue, parseIdList } from '../model1/src/catalogue.js'
import { loadAnnotations } from '../model1/src/annotations.js'
import { evidenceInNote, cleanTagReply, checkTagReply } from '../model1/src/tagging.js'
import { countFeatures } from '../model1/src/counting.js'
import { runPipeline, contextSize } from '../model1/src/pipeline.js'
import { evaluateRun } from '../model1/src/evaluate.js'
import { createOllamaClient, normaliseHost, readChatStream } from '../model1/src/ollama.js'
import { categoryRange, taggingSystemPrompt, groupingUserPrompt, signalUserPrompt } from '../model1/src/prompts.js'
import { assembleSignalCatalogue, checkGrouping, checkSignals, synthesise } from '../model1/src/synthesis.js'
import { observationSummary, withExampleInterpretations, withObservationEvidence } from '../model1/src/observations.js'
import { selectSignals } from '../model1/src/selection.js'
import { attachReview, findReviewItems } from '../model1/src/review.js'
import { buildWorkbook } from '../src/lib/annotationData.js'

test('the tagging prompt exposes linked general features and preserves genuine uncertainty', () => {
  const prompt = taggingSystemPrompt({ features: [
    { id: 'G005', category: 'Questioning', name: 'Elicit priorities', behaviour: 'Asks which goal matters most' },
    { id: 'I010', category: 'Insurance', name: 'Priorities among goals', behaviour: 'Asks which protection need matters most', linked_general_id: 'G005' },
  ] })
  assert.match(prompt, /I010.*General feature: G005/)
  assert.match(prompt, /both be tagged when the note supports both/)
  assert.match(prompt, /industry-specific feature only when the note itself supports/)
  assert.match(prompt, /Still report genuine uncertainty/)
})

// research sheets put a title above the table and leave column A empty, so the test does too
function researchSheet(headers, rows, extraTables = []) {
  const aoa = [[], [null, 'Title'], [null, 'Sheet'], [], [null, 'Note'], [], [null, ...headers], ...rows.map((row) => [null, ...row])]
  for (const table of extraTables) aoa.push([], [], [null, ...table.headers], ...table.rows.map((row) => [null, ...row]))
  return XLSX.utils.aoa_to_sheet(aoa)
}

function syntheticWorkbook() {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, researchSheet(
    ['Signal ID', 'Category', 'Signal', 'Evidence unit', 'Observable behaviour', 'Invented example', 'Opportunity / caution', 'Evidence modality', 'AnnoMI relationship', 'AnnoMI field', 'Mapping limit', 'Research basis', 'Status'],
    [
      ['G010', 'Listening', 'Simple reflection', 'Multiple turns', 'Restates the meaning', 'Cost matters to you.', 'Must match', 'Transcript', 'Direct', 'x', 'x', 'MITI', 'Proposed'],
      ['G054', 'Concerns', 'Dismissive response', 'Multiple turns', 'Minimises a concern', 'That concern is silly.', 'Context', 'Transcript', 'None', 'x', 'x', 'MI', 'Proposed'],
    ],
  ), 'Signals')
  XLSX.utils.book_append_sheet(book, researchSheet(
    ['Application ID', 'Industry', 'Category', 'Application', 'General signal ID', 'Connection status', 'Observable behaviour', 'Invented example', 'Opportunity / caution', 'Evidence', 'Research basis', 'Status'],
    [
      ['I004', 'Insurance', 'Discovery', 'Budget range', 'G007', 'Proposed', 'Asks what premium is manageable', 'What range fits?', 'x', 'Transcript', 'MoneySense', 'Proposed'],
      ['H001', 'Healthcare', 'Agenda', 'Invite patient agenda', 'G029', 'Proposed', 'Asks what to address', 'What today?', 'x', 'Transcript', 'AHRQ', 'Proposed'],
    ],
  ), 'Industry')
  XLSX.utils.book_append_sheet(book, researchSheet(
    ['Competency ID', 'Module', 'Competency', 'Indicator'],
    [['G1', 'General', 'Active listening', 'Accurate reflection']],
  ), 'Competencies')
  XLSX.utils.book_append_sheet(book, researchSheet(
    ['Link type', 'From ID', 'From description', 'To ID'],
    [['Competency to signal', 'G1', 'x', 'G010'], ['Rubric to signal', 'A3.1-05', 'x', 'G010']],
  ), 'Mappings')
  XLSX.utils.book_append_sheet(book, researchSheet(
    ['Rule', 'Topic', 'What to do / record'],
    [['01', 'Start', 'x']],
    [{ headers: ['Signal ID', 'Main signal', 'Candidate measurement', 'Key / mapping / code range'], rows: [['LG01', 'Reflection coverage', 'x', 'Maps to G1; G010–G013, G020. Codes 0–1.']] }],
  ), 'Labelling Guide')
  return book
}

test('id lists expand ranges and keep competency ids', () => {
  assert.deepEqual(parseIdList('Maps to G1; G010–G013, G020. Codes 0–1.'), ['G010', 'G011', 'G012', 'G013', 'G1', 'G020'])
  assert.deepEqual(parseIdList('Maps to I1; I001–I003, I006-I007.'), ['I001', 'I002', 'I003', 'I006', 'I007', 'I1'])
})

test('catalogue reads tables below a title, filters industries and links mappings', () => {
  const catalogue = buildCatalogue(syntheticWorkbook())
  assert.deepEqual(catalogue.features.map((feature) => feature.id), ['G010', 'G054', 'I004'])
  const reflection = catalogue.features[0]
  assert.equal(reflection.behaviour, 'Restates the meaning')
  assert.deepEqual(reflection.competency_ids, ['G1'])
  assert.deepEqual(reflection.rubric_ids, ['A3.1-05'])
  assert.deepEqual(reflection.lg_ids, ['LG01'])
  assert.equal(catalogue.features[2].linked_general_id, 'G007')
  assert.equal(buildCatalogue(syntheticWorkbook(), { industries: ['all'] }).features.length, 4)
})

test('annotations load from the app export and skip drafts unless asked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model1-'))
  const note = (id, text) => ({ id, timestampSeconds: 12.5, text, createdAt: '', updatedAt: '' })
  const sessions = [
    { recordingCode: 'R1', facilitatorId: 'fac-a', status: 'completed', notes: [note('n1', 'Good reflection'), note('n2', '')] },
    { recordingCode: 'R1', facilitatorId: 'fac-b', status: 'draft', notes: [note('n3', 'Draft note')] },
  ]
  const path = join(dir, 'export.xlsx')
  writeFileSync(path, XLSX.write(buildWorkbook(sessions), { type: 'buffer', bookType: 'xlsx' }))

  const loaded = loadAnnotations(path)
  assert.deepEqual(loaded.notes.map((n) => n.note_id), ['n1'])
  assert.deepEqual(loaded.skipped, { drafts: 1, empty: 1 })
  assert.equal(loaded.notes[0].timestamp_seconds, 12.5)
  assert.equal(loadAnnotations(path, { includeDrafts: true }).notes.length, 2)
})

test('json annotations never pass extra fields such as gold answers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model1-'))
  const path = join(dir, 'notes.json')
  writeFileSync(path, JSON.stringify([{ note_id: 'n1', recording_id: 'R1', facilitator_id: 'f', timestamp_seconds: 3, text: 'hi', gold: { features: ['G010'] } }]))
  const [note] = loadAnnotations(path).notes
  assert.equal('gold' in note, false)
})

test('evidence must come from the note, in english or thai', () => {
  const note = "Adviser: 'so keeping the monthly cost manageable is really important to you'. Nice reflection."
  assert.equal(evidenceInNote('keeping the monthly cost manageable is really important to you', note), true)
  assert.equal(evidenceInNote('Keeping the monthly cost manageable, is really important to you!', note), true)
  assert.equal(evidenceInNote('the adviser pressured her to sign', note), false)
  assert.equal(evidenceInNote('', note), false)
  const thai = 'ลูกค้าขอเวลาปรึกษาสามีก่อน แต่ที่ปรึกษายังกดดันให้เซ็นสัญญาวันนี้'
  assert.equal(evidenceInNote('ที่ปรึกษายังกดดันให้เซ็นสัญญาวันนี้', thai), true)
  assert.equal(evidenceInNote('the adviser still pressured her to sign today', thai), false)
})

test('one tag per feature, and a tagged note is always relevant', () => {
  const reply = {
    features: [
      { feature_id: 'G010', evidence: 'reflected', occurrence: 'present', facilitator_view: 'positive', confidence: 'high' },
      { feature_id: 'G010', evidence: 'again', occurrence: 'present', facilitator_view: 'positive', confidence: 'low' },
    ],
    new_behaviour: '',
    relevant: false,
  }
  const cleaned = cleanTagReply(reply, { text: 'Adviser reflected her worry' })
  assert.equal(cleaned.features.length, 1)
  assert.equal(cleaned.features[0].evidence_verified, true)
  assert.equal(cleaned.relevant, true)
})

test('possible extra matches stay visible but do not count or flag an otherwise clear note', () => {
  const note = { note_id: 'n1', recording_id: 'r1', facilitator_id: 'f1', timestamp_seconds: 4, text: 'Reflected the cost worry accurately.' }
  const feature = { feature_id: 'G010', evidence: 'Reflected the cost worry', occurrence: 'present', facilitator_view: 'positive', confidence: 'high', doubt: '' }
  const possible = { feature_id: 'G020', evidence: 'cost worry', doubt: 'Could be a simple reflection.', requires_review: false }
  const cleaned = cleanTagReply({ features: [feature], possible_features: [possible], new_behaviour: '', relevant: true }, note)
  assert.equal(cleaned.possible_features[0].evidence_verified, true)
  const result = { ...note, ...cleaned }
  const catalogue = { features: [{ id: 'G010', name: 'Reflection', behaviour: 'Reflects', category: 'Listening' }, { id: 'G020', name: 'Concern', behaviour: 'Names concern', category: 'Listening' }] }
  assert.deepEqual(countFeatures([result], catalogue).items.map((item) => item.key), ['G010'])
  assert.deepEqual(findReviewItems([result], {}, new Map(catalogue.features.map((f) => [f.id, f]))), [])
  assert.equal(checkTagReply({ features: [feature], possible_features: [possible] }, new Set(['G010', 'G020'])).length, 0)
  assert.match(checkTagReply({ features: [feature], possible_features: [{ ...possible, feature_id: 'G010' }] }, new Set(['G010', 'G020']))[0], /both/)
})

test('medium confidence keeps doubts for reference without masking other review reasons', () => {
  const medium = { feature_id: 'G010', confidence: 'medium', doubt: 'Possibly a summary.', evidence_verified: true }
  const low = { feature_id: 'G012', confidence: 'low', doubt: '', evidence_verified: true }
  const items = findReviewItems([
    { note_id: 'accepted', features: [medium] },
    { note_id: 'no-doubt', features: [{ ...medium, doubt: '' }] },
    { note_id: 'bad-quote', features: [{ ...medium, evidence_verified: false }] },
    { note_id: 'mixed', features: [medium, low] },
    { note_id: 'new', features: [medium], new_behaviour: 'Nods while listening.' },
  ])
  assert.deepEqual(items.map(item => [item.note_id, item.reasons.map(r => r.kind)]), [
    ['bad-quote', ['quote']],
    ['mixed', ['doubt']],
    ['new', ['new']],
  ])
  assert.equal(items[1].reasons[0].feature_id, 'G012')
  assert.equal(medium.doubt, 'Possibly a summary.')
  assert.equal(medium.confidence, 'medium')
  assert.equal(medium.reviewed, undefined)
})

test('important or only possible matches still trigger review', () => {
  const main = { feature_id: 'G010', confidence: 'high', doubt: '', evidence_verified: true }
  const maybe = { feature_id: 'G054', evidence: 'dismissed', doubt: 'Unclear whether dismissed.', requires_review: true }
  const results = [
    { note_id: 'critical', features: [{ ...main, confidence: 'medium', doubt: 'Not clear.' }], possible_features: [maybe] },
    { note_id: 'only', features: [], possible_features: [{ ...maybe, requires_review: false }] },
    { note_id: 'uncertain-main', features: [{ ...main, confidence: 'low', doubt: 'Not clear.' }], possible_features: [] },
  ]
  const items = findReviewItems(results)
  assert.deepEqual(items.map((item) => item.note_id), ['critical', 'only', 'uncertain-main'])
  assert.deepEqual(items.map((item) => item.reasons[0].kind), ['possible', 'possible', 'doubt'])
  const reviewedCatalogue = attachReview({ categories: [{ signals: [{ source_feature_ids: ['G010'], evidence_note_ids: ['critical'] }] }] }, items, {})
  assert.equal(reviewedCatalogue.categories[0].signals[0].needs_review, true)
  const concerns = new Map([['G054', { id: 'G054', category: 'Concerns' }]])
  assert.equal(findReviewItems([{ note_id: 'concern', features: [main], possible_features: [{ ...maybe, requires_review: false }] }], {}, concerns).length, 1)
})

test('counting merges the same moment across facilitators and drops unverified tags', () => {
  const catalogue = { features: [{ id: 'G010', name: 'Simple reflection', behaviour: 'Restates', category: 'Listening', competency_ids: [], lg_ids: [] }] }
  const tag = (verified, view = 'positive') => ({ feature_id: 'G010', evidence: 'x', occurrence: 'present', facilitator_view: view, confidence: 'high', evidence_verified: verified })
  const results = [
    { note_id: 'a', recording_id: 'R1', facilitator_id: 'f1', timestamp_seconds: 100, features: [tag(true)] },
    { note_id: 'b', recording_id: 'R1', facilitator_id: 'f2', timestamp_seconds: 110, features: [tag(true)] },
    { note_id: 'c', recording_id: 'R1', facilitator_id: 'f3', timestamp_seconds: 400, features: [tag(true, 'negative')] },
    { note_id: 'd', recording_id: 'R2', facilitator_id: 'f1', timestamp_seconds: 100, features: [tag(false)] },
    { note_id: 'e', recording_id: 'R2', facilitator_id: 'f1', timestamp_seconds: 200, features: [], new_behaviour: 'Uses the customer name.', text: 'used her name' },
  ]
  const counted = countFeatures(results, catalogue, { eventWindowSeconds: 20 })
  const [reflection, extra] = counted.items
  assert.equal(reflection.counts.notes, 3)
  assert.equal(reflection.counts.events, 2)
  assert.equal(reflection.counts.facilitators, 3)
  assert.equal(reflection.counts.recordings, 1)
  assert.equal(reflection.counts.negative, 1)
  assert.equal(counted.unverified_tags.length, 1)
  assert.equal(extra.key, 'NEW-01')
  assert.equal(extra.is_new, true)
  assert.equal(extra.counts.present, 0)
  assert.equal(extra.counts.occurrence_not_recorded, 1)
  assert.equal(extra.counts.view_not_recorded, 1)
})

test('linked general and industry tags retain their overlap while signal evidence counts distinct notes', () => {
  const catalogue = { features: [
    { id: 'G005', name: 'Elicit priorities', behaviour: 'Asks what matters most', category: 'Questioning' },
    { id: 'I010', name: 'Protection priorities', behaviour: 'Asks which protection need matters most', category: 'Insurance', linked_general_id: 'G005' },
  ] }
  const tag = (feature_id, evidence_verified = true) => ({ feature_id, evidence: 'asked which matters most', occurrence: 'present', facilitator_view: 'positive', evidence_verified })
  const note = (note_id, features) => ({ note_id, recording_id: 'r1', facilitator_id: note_id, timestamp_seconds: 1, features })
  const { items } = countFeatures([note('shared', [tag('G005'), tag('I010')]), note('general', [tag('G005')]), note('specific', [tag('I010')]), note('unverified', [tag('I010', false)])], catalogue)
  const general = items.find((item) => item.key === 'G005')
  const specific = items.find((item) => item.key === 'I010')
  assert.deepEqual(general.related_features, [{ feature_id: 'I010', shared_note_count: 1 }])
  assert.deepEqual(specific.related_features, [{ feature_id: 'G005', shared_note_count: 1 }])
  assert.match(groupingUserPrompt(items), /G005 \(1 shared note\(s\)\)/)
  assert.match(signalUserPrompt({ category: 'Priorities', description: '' }, items), /I010 \(1 shared note\(s\)\)/)
  const result = assembleSignalCatalogue({ categories: [{ category: 'Priorities', signals: [{ signal: 'Asks which goal matters most.', item_keys: ['G005', 'I010'], importance_score: 4, rationale: 'The notes cover customer priorities.' }] }], items, meta: { dataStatus: 'Synthetic', synthesisModel: 'fake', provenance: {} } })
  const signal = result.categories[0].signals[0]
  assert.equal(signal.note_count, 3)
  assert.equal(signal.observation_summary.facilitator_view.positive, 3)
  assert.deepEqual(signal.source_feature_links, [{ industry_feature_id: 'I010', general_feature_id: 'G005', shared_note_count_in_run: 1 }])
  assert.deepEqual(new Set(signal.source_feature_ids), new Set(['G005', 'I010']))
})

test('a broad feature can produce separate signals with only their own evidence', async () => {
  const catalogue = { features: [{ id: 'G010', name: 'Respond', behaviour: 'Addresses concerns and refers to them later', category: 'Listening' }], competencies: [] }
  const tag = (note_id, facilitator_id, recording_id, evidence) => ({ note_id, facilitator_id, recording_id, timestamp_seconds: 1, features: [{ feature_id: 'G010', evidence, evidence_verified: true, occurrence: 'present', facilitator_view: 'positive' }] })
  const { items } = countFeatures([
    tag('n1', 'fac1', 'r1', 'Responded to the concern.'),
    tag('n2', 'fac2', 'r2', 'Referred to the concern when explaining the option.'),
  ], catalogue)
  const signals = [
    { signal: 'Responds to the customer’s concern.', item_keys: ['G010'], evidence_note_ids: ['n1'], importance_score: 4, rationale: 'Noticed in a note.' },
    { signal: 'Refers to the concern when explaining an option.', item_keys: ['G010'], evidence_note_ids: ['n2'], importance_score: 4, rationale: 'Noticed in a note.' },
  ]
  assert.deepEqual(checkSignals({ signals }, ['G010'], items), [])
  assert.match(checkSignals({ signals: [{ ...signals[0], evidence_note_ids: ['unknown'] }] }, ['G010'], items).join(' '), /no evidence|unrelated/)
  let attempts = 0
  const client = { chat: async ({ messages }) => {
    if (messages[0].content.includes('Group them into broader')) return { message: { content: JSON.stringify({ categories: [{ category: 'Listening', description: '', item_keys: ['G010'] }] }) } }
    attempts += 1
    const answer = attempts === 1 ? [{ ...signals[0], evidence_note_ids: ['unknown'] }, signals[1]] : signals
    return { message: { content: JSON.stringify({ signals: answer }) } }
  } }
  const output = await synthesise(client, { model: 'fake', catalogue, items, options: {}, meta: { dataStatus: 'Synthetic', synthesisModel: 'fake', provenance: {} } })
  const produced = output.catalogue.categories[0].signals
  assert.equal(attempts, 2)
  assert.equal(produced.length, 2)
  assert.deepEqual(produced.map((entry) => entry.evidence_note_ids), [['n1'], ['n2']])
  assert.deepEqual(produced.map((entry) => [entry.note_count, entry.facilitator_count, entry.recording_count]), [[1, 1, 1], [1, 1, 1]])
  assert.ok(produced.every((entry) => entry.source_feature_ids[0] === 'G010'))
  assert.equal(JSON.stringify(produced).includes('Responded to the concern.'), false)

  const emptyClient = { chat: async ({ messages }) => ({ message: { content: JSON.stringify(messages[0].content.includes('Group them into broader') ? { categories: [{ category: 'Listening', description: '', item_keys: ['G010'] }] } : { signals: [] }) } }) }
  const omitted = await synthesise(emptyClient, { model: 'fake', catalogue, items, options: {}, meta: { dataStatus: 'Synthetic', synthesisModel: 'fake', provenance: {} } })
  assert.equal(omitted.catalogue.categories.length, 0)
  assert.match(omitted.warnings.join(' '), /no signal was written.*G010/)
})

test('a negative new behaviour retains its direction through counts and the Model 2 handoff', () => {
  const note = { note_id: 'n1', recording_id: 'R1', facilitator_id: 'f1', timestamp_seconds: 640, text: 'Spoke very fast throughout, hard to follow even for me.' }
  const reply = { features: [], new_behaviour: 'Speaks very fast, making the conversation hard to follow.', new_behaviour_occurrence: 'present', new_behaviour_view: 'negative', relevant: true }
  const result = { ...note, ...cleanTagReply(reply, note) }
  const { items } = countFeatures([result], { features: [] })
  assert.equal(items[0].counts.present, 1)
  assert.equal(items[0].counts.negative, 1)
  assert.equal(items[0].counts.positive, 0)
  const catalogue = assembleSignalCatalogue({ categories: [{ category: 'Clear communication', signals: [{ signal: 'Speaks at a pace the customer can follow.', item_keys: ['NEW-01'], importance_score: 4, rationale: 'A facilitator noticed the fast pace.' }] }], items, meta: { dataStatus: 'Synthetic', synthesisModel: 'fake', provenance: {} } })
  const handoff = selectSignals(catalogue, ['SIG-001'])
  const signal = handoff.categories[0].signals[0]
  assert.deepEqual(signal.evidence_observations, [{ note_id: 'n1', source_type: 'new_behaviour', behaviour: reply.new_behaviour, occurrence: 'present', facilitator_view: 'negative', interpretation_source: 'model', evidence_verified: null }])
  assert.equal(signal.observation_summary.facilitator_view.negative, 1)
  assert.equal(JSON.stringify(signal.evidence_observations).includes(note.text), false)
})

test('the example labels the fast-speaking note manually without changing the original model tags', () => {
  const original = JSON.parse(readFileSync('model1/sample-data/signal_discovery_example.json', 'utf8'))
  assert.equal(original.tags['fake-note-034'].new_behaviour_view, undefined)
  const example = withExampleInterpretations(original)
  const signals = withObservationEvidence(example.output, example.tags).categories.flatMap((category) => category.signals)
  const observation = signals.flatMap((signal) => signal.evidence_observations || []).find((item) => item.note_id === 'fake-note-034' && item.source_type === 'new_behaviour')
  assert.equal(observation.occurrence, 'present')
  assert.equal(observation.facilitator_view, 'negative')
  assert.equal(observation.interpretation_source, 'manual_example')
  assert.equal(original.tags['fake-note-034'].new_behaviour_view, undefined)
})

test('new behaviours cannot be labelled not applicable and absent observations remain absent', () => {
  const reply = { features: [], new_behaviour: 'Explains the next step.', new_behaviour_occurrence: 'absent', new_behaviour_view: 'negative', relevant: true }
  assert.deepEqual(checkTagReply(reply, new Set()), [])
  assert.equal(checkTagReply({ ...reply, new_behaviour_view: 'not_applicable' }, new Set()).length, 1)
  const cleaned = cleanTagReply(reply, { text: 'Did not explain the next step.' })
  const { items } = countFeatures([{ ...cleaned, note_id: 'n1', recording_id: 'r', facilitator_id: 'f' }], { features: [] })
  assert.equal(items[0].counts.absent, 1)
  assert.equal(items[0].counts.negative, 1)
})

test('legacy signals preserve recorded views and do not guess missing ones', () => {
  const old = JSON.parse(readFileSync('model1/sample-data/signal_discovery_example.json', 'utf8'))
  const output = withObservationEvidence(old.output, old.tags)
  const signals = output.categories.flatMap((category) => category.signals)
  const fast = signals.find((signal) => signal.evidence_note_ids.includes('fake-note-034'))
  const fastObservation = fast.evidence_observations.find((observation) => observation.note_id === 'fake-note-034')
  assert.equal(fastObservation.facilitator_view, 'not_recorded')
  assert.equal(fastObservation.occurrence, 'not_recorded')
  const dismissed = signals.flatMap((signal) => signal.evidence_observations || []).find((observation) => observation.note_id === 'fake-note-022' && observation.feature_id === 'G054')
  assert.equal(dismissed.facilitator_view, 'negative')
  assert.equal(dismissed.occurrence, 'present')
  assert.equal(old.output.categories.flatMap((category) => category.signals).some((signal) => signal.evidence_observations), false)
})

test('observation summaries count notes per view without duplicating repeated matches', () => {
  const summary = observationSummary([
    { note_id: 'n1', occurrence: 'present', facilitator_view: 'negative' },
    { note_id: 'n1', occurrence: 'present', facilitator_view: 'negative' },
    { note_id: 'n1', occurrence: 'absent', facilitator_view: 'positive' },
  ])
  assert.equal(summary.note_count, 1)
  assert.equal(summary.facilitator_view.negative, 1)
  assert.equal(summary.facilitator_view.positive, 1)
  assert.equal(summary.occurrence.present, 1)
  assert.equal(summary.occurrence.absent, 1)
})

test('grouping allows few categories for few items and ignores empty ones', () => {
  assert.deepEqual(categoryRange(3), [1, 3])
  assert.deepEqual(categoryRange(6), [2, 3])
  assert.deepEqual(categoryRange(30), [3, 7])
  const reply = { categories: [{ category: 'A', item_keys: ['G010', 'G054'] }, { category: 'B', item_keys: [] }] }
  assert.deepEqual(checkGrouping(reply, ['G010', 'G054']), [])
  assert.match(checkGrouping({ categories: [{ category: 'A', item_keys: ['G010'] }] }, ['G010', 'G054'])[0], /G054/)
})

test('streamed ollama replies are joined, even when a line is split across chunks', async () => {
  const lines = [
    { message: { content: '{"a":' }, done: false },
    { message: { content: ' 1}' }, done: false },
    { message: { content: '' }, done: true, eval_count: 7, prompt_eval_count: 40 },
  ].map((part) => `${JSON.stringify(part)}\n`).join('')
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(lines.slice(0, 25)))
      controller.enqueue(encoder.encode(lines.slice(25)))
      controller.close()
    },
  })
  const fetchImpl = async () => new Response(body, { status: 200 })
  const reply = await createOllamaClient({ host: 'x:1', fetchImpl }).chat({ model: 'm', messages: [] })
  assert.equal(reply.message.content, '{"a": 1}')
  assert.equal(reply.eval_count, 7)
  await assert.rejects(readChatStream([encoder.encode('{"error":"model crashed"}\n')]), /model crashed/)
})

test('context window grows when the prompt would not fit', () => {
  assert.equal(contextSize(1000, 1024), 8192)
  assert.equal(contextSize(9000, 1024), 11264)
  assert.equal(normaliseHost('0.0.0.0:11434'), 'http://127.0.0.1:11434')
  assert.equal(normaliseHost('http://localhost:11434/'), 'http://localhost:11434')
})

// fake ollama: answers each step from a script so the whole pipeline runs without a model
function fakeOllama({ badFirstTagReply = false } = {}) {
  const calls = []
  let tagCalls = 0
  const tagAnswers = {
    'Reflected the cost worry.': { features: [{ evidence: 'Reflected the cost worry', feature_id: 'G010', occurrence: 'present', facilitator_view: 'positive', confidence: 'high' }], new_behaviour: '', relevant: true },
    'Brushed off her worry.': { features: [{ evidence: 'Brushed off her worry', feature_id: 'G054', occurrence: 'present', facilitator_view: 'negative', confidence: 'high' }], new_behaviour: '', relevant: true },
    'Reflected her worry well.': { features: [{ evidence: 'Reflected her worry well', feature_id: 'G010', occurrence: 'present', facilitator_view: 'positive', confidence: 'high' }], new_behaviour: '', relevant: true },
    'Camera is blurry.': { features: [], new_behaviour: '', relevant: false },
  }
  return {
    calls,
    host: 'http://fake',
    version: async () => ({ version: 'fake' }),
    show: async () => ({ details: { parameter_size: '0B' }, capabilities: ['completion'] }),
    tags: async () => ({ models: [] }),
    chat: async ({ messages, think }) => {
      calls.push({ messages, think })
      const system = messages[0].content
      const user = messages[1].content
      if (system.includes('Decide which communication features')) {
        tagCalls += 1
        if (badFirstTagReply && tagCalls === 1) return { message: { content: '{not json' } }
        const text = user.split('"""\n')[1].split('\n"""')[0]
        return { message: { content: JSON.stringify(tagAnswers[text]) } }
      }
      if (system.includes('Group them into broader competency categories')) {
        return { message: { content: JSON.stringify({ categories: [{ category: 'Listening and Responding', description: 'x', item_keys: ['G010', 'G054'] }] }) } }
      }
      return {
        message: {
          content: JSON.stringify({
            signals: [
              { signal: 'Responds to concerns without dismissing them.', item_keys: ['G054'], evidence_note_ids: ['n3'], importance_score: 4.62, rationale: 'Criticised when missing.' },
              { signal: 'Restates the customer\'s concern.', item_keys: ['G010'], evidence_note_ids: ['n1', 'n2'], importance_score: 4.9, rationale: 'Two facilitators noticed it.' },
            ],
          }),
        },
      }
    },
  }
}

const pipelineCatalogue = {
  features: [
    { id: 'G010', name: 'Simple reflection', behaviour: 'Restates the meaning', category: 'Listening', competency_ids: ['G1'], lg_ids: ['LG01'] },
    { id: 'G054', name: 'Dismissive response', behaviour: 'Minimises a concern', category: 'Concerns', competency_ids: [], lg_ids: ['LG15'] },
  ],
  competencies: [{ id: 'G1', module: 'General', name: 'Active listening', indicator: 'Accurate reflection' }],
  file: { path: 'catalogue.json', sha256: 'abc' },
}

const pipelineNotes = {
  notes: [
    { note_id: 'n1', recording_id: 'R1', facilitator_id: 'f1', timestamp_seconds: 10, text: 'Reflected the cost worry.' },
    { note_id: 'n2', recording_id: 'R1', facilitator_id: 'f2', timestamp_seconds: 12, text: 'Reflected her worry well.' },
    { note_id: 'n3', recording_id: 'R2', facilitator_id: 'f1', timestamp_seconds: 50, text: 'Brushed off her worry.' },
    { note_id: 'n4', recording_id: 'R2', facilitator_id: 'f2', timestamp_seconds: 90, text: 'Camera is blurry.' },
  ],
  skipped: { drafts: 0, empty: 0 },
  source: { file: 'notes.xlsx', sha256: 'def' },
}

test('pipeline writes the model 2 handoff in the agreed format', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'model1-run-'))
  const client = fakeOllama({ badFirstTagReply: true })
  const result = await runPipeline(client, { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', outDir, dataStatus: 'Test data.', log: () => {} })

  const sample = JSON.parse(readFileSync('model1/contract/sample_signal_catalogue.json', 'utf8'))
  const output = JSON.parse(readFileSync(result.outputPath, 'utf8'))
  for (const key of Object.keys(sample)) assert.ok(key in output, `missing top-level key ${key}`)
  for (const key of Object.keys(sample.categories[0])) assert.ok(key in output.categories[0], `missing category key ${key}`)
  for (const key of Object.keys(sample.categories[0].signals[0])) assert.ok(key in output.categories[0].signals[0], `missing signal key ${key}`)
  assert.equal(output.output_type, 'communication_signal_catalogue')
  assert.equal(output.review_status, 'pending_facilitator_review')

  // ranked by the model's score, ids numbered in rank order, counts worked out from the data
  const [first, second] = output.categories[0].signals
  assert.equal(output.categories[0].category_id, 'CAT-01')
  assert.deepEqual([first.signal_id, first.rank, first.importance_score], ['SIG-001', 1, 4.9])
  assert.deepEqual([second.signal_id, second.rank, second.importance_score], ['SIG-002', 2, 4.6])
  assert.deepEqual(first.source_feature_ids, ['G010'])
  assert.equal(first.facilitator_count, 2)
  assert.deepEqual(first.evidence_note_ids, ['n1', 'n2'])

  // the broken first reply was retried and both attempts were logged
  const tags = readFileSync(join(result.runPath, 'tags.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(tags[0].attempts.length, 2)
  assert.equal(tags.find((t) => t.note_id === 'n4').relevant, false)
  assert.equal(client.calls[0].think, undefined)
  const runLog = JSON.parse(readFileSync(join(result.runPath, 'run_log.json'), 'utf8'))
  assert.equal(runLog.inputs.annotations.sha256, 'def')
  assert.ok(runLog.prompts.tagging_system.includes('G010 [Listening] Simple reflection'))
})

test('a resumed run does not re-tag notes it already has', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'model1-run-'))
  const first = await runPipeline(fakeOllama(), { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', outDir, dataStatus: 'x', log: () => {} })
  const client = fakeOllama()
  await runPipeline(client, { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', runDir: first.runPath, dataStatus: 'x', log: () => {} })
  const tagCalls = client.calls.filter((call) => call.messages[0].content.includes('Decide which communication features'))
  assert.equal(tagCalls.length, 0)
})

test('evaluation counts acceptable alternatives as right but only gold features for recall', () => {
  const gold = new Map([['n1', { features: ['G010'], also_acceptable: ['G020'] }], ['n2', { features: [], relevant: false }]])
  const results = [
    { note_id: 'n1', features: [{ feature_id: 'G020', evidence_verified: true }], attempts: [] },
    { note_id: 'n2', features: [], attempts: [] },
  ]
  const report = evaluateRun(results, gold)
  assert.equal(report.precision, 1)
  assert.equal(report.recall, 0)
  assert.equal(report.irrelevant_notes_correct, 1)
})

test('command line runs tag each note once even with an old second-check setting', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'model1-run-'))
  const client = fakeOllama()
  const result = await runPipeline(client, { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', checkModel: 'fake-check', outDir, dataStatus: 'x', log: () => {} })
  const tagCalls = client.calls.filter((call) => call.messages[0].content.includes('Decide which communication features'))
  assert.equal(tagCalls.length, pipelineNotes.notes.length)
  assert.equal(existsSync(join(result.runPath, 'second_opinion.jsonl')), false)
  const review = JSON.parse(readFileSync(join(result.runPath, 'review.json'), 'utf8'))
  assert.equal(review.summary.second_opinion_used, false)
  assert.equal(result.catalogue.provenance.check_model, null)
})

test('command line resumes an older run without repeating the second pass', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'model1-run-'))
  const first = await runPipeline(fakeOllama(), { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', outDir, dataStatus: 'x', log: () => {} })
  const identityPath = join(first.runPath, 'model_identity.json')
  const identity = JSON.parse(readFileSync(identityPath, 'utf8'))
  writeFileSync(identityPath, JSON.stringify({ ...identity, checkModel: 'old-checker' }))
  const oldChecksPath = join(first.runPath, 'second_opinion.jsonl')
  writeFileSync(oldChecksPath, '{"note_id":"n1"}\n')
  const client = fakeOllama()
  const resumed = await runPipeline(client, { catalogue: pipelineCatalogue, annotations: pipelineNotes, model: 'fake', runDir: first.runPath, dataStatus: 'x', log: () => {} })
  assert.equal(client.calls.filter((call) => call.messages[0].content.includes('Decide which communication features')).length, 0)
  assert.equal(readFileSync(oldChecksPath, 'utf8'), '{"note_id":"n1"}\n')
  assert.equal(resumed.catalogue.review_summary.second_opinion_used, false)
})
