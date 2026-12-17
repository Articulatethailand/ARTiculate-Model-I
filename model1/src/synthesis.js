import { chatJson } from './structured.js'
import { observationSummary } from './observations.js'
import {
  groupingSchema, groupingSystemPrompt, groupingUserPrompt,
  signalSchema, signalSystemPrompt, signalUserPrompt,
} from './prompts.js'

const OTHER_CATEGORY = 'Other observed behaviours'

// finds keys that are missing or used more than once across a list of groups
function keyProblems(groups, keys, label) {
  const problems = []
  const used = new Map()
  for (const group of groups) {
    for (const key of group.item_keys || []) used.set(key, (used.get(key) || 0) + 1)
  }
  const missing = keys.filter((key) => !used.has(key))
  const repeated = [...used].filter(([, count]) => count > 1).map(([key]) => key)
  const unknown = [...used.keys()].filter((key) => !keys.includes(key))
  if (missing.length) problems.push(`these item keys are not in any ${label}: ${missing.join(', ')}`)
  if (repeated.length) problems.push(`these item keys are in more than one ${label}: ${repeated.join(', ')}`)
  if (unknown.length) problems.push(`these keys do not exist: ${unknown.join(', ')}`)
  return problems
}

export function checkGrouping(reply, keys) {
  const categories = reply?.categories
  if (!Array.isArray(categories) || !categories.length) return ['"categories" must be a non-empty list']
  const problems = keyProblems(categories, keys, 'category')
  // empty categories are dropped in code, so they are not worth a slow retry
  const used = categories.filter((category) => category.item_keys?.length)
  if (used.length > 8) problems.push(`use at most 7 categories, not ${used.length}`)
  used.forEach((category, i) => {
    if (!String(category.category || '').trim()) problems.push(`category ${i + 1} has no name`)
  })
  return problems
}

export function checkSignals(reply, keys, items = []) {
  const signals = reply?.signals
  if (!Array.isArray(signals)) return ['"signals" must be a list']
  const problems = []
  const byKey = new Map(items.map((item) => [item.key, item]))
  signals.forEach((signal, i) => {
    if (!String(signal.signal || '').trim()) problems.push(`signals[${i}].signal is empty`)
    const score = Number(signal.importance_score)
    if (!(score >= 1 && score <= 5)) problems.push(`signals[${i}].importance_score must be between 1 and 5`)
    const signalKeys = Array.isArray(signal.item_keys) ? signal.item_keys : []
    const noteIds = Array.isArray(signal.evidence_note_ids) ? signal.evidence_note_ids : []
    if (!signalKeys.length) problems.push(`signals[${i}] needs at least one item key`)
    if (!noteIds.length) problems.push(`signals[${i}] needs supporting evidence note IDs`)
    if (new Set(signalKeys).size !== signalKeys.length) problems.push(`signals[${i}] repeats an item key`)
    for (const key of signalKeys) {
      if (!keys.includes(key)) { problems.push(`signals[${i}] has unknown item key ${key}`); continue }
      if (byKey.size && !noteIds.some((id) => byKey.get(key)?.note_ids.includes(id))) problems.push(`signals[${i}] has no evidence for ${key}`)
    }
    if (byKey.size) {
      const allowed = new Set(signalKeys.flatMap((key) => byKey.get(key)?.note_ids || []))
      for (const id of noteIds) if (!allowed.has(id)) problems.push(`signals[${i}] has unrelated evidence note ${id}`)
    }
  })
  return problems
}

// keeps the first use of each key and drops unknown keys, returns the keys that ended up unused
function dedupeKeys(groups, keys) {
  const seen = new Set()
  for (const group of groups) {
    group.item_keys = (group.item_keys || []).filter((key) => keys.includes(key) && !seen.has(key) && seen.add(key))
  }
  return keys.filter((key) => !seen.has(key))
}

async function groupItems(client, { model, catalogue, items, options, think, log, warnings, signal }) {
  const keys = items.map((item) => item.key)
  const system = groupingSystemPrompt(catalogue, items.length)
  const user = groupingUserPrompt(items)
  const entry = { step: 'grouping', system, user, attempts: [] }
  log.push(entry)
  let categories
  try {
    const { value } = await chatJson(client, {
      model, system, user, schema: groupingSchema(keys), options, think, signal,
      check: (reply) => checkGrouping(reply, keys),
      onAttempt: (attempt) => entry.attempts.push(attempt),
    })
    categories = value.categories
  } catch (error) {
    if (error.name === 'AbortError' || !error.lastValue?.categories?.length) throw error
    categories = error.lastValue.categories
    warnings.push(`grouping still had problems after retries (${error.message}), repaired in code`)
  }

  const leftover = dedupeKeys(categories, keys)
  categories = categories.filter((category) => category.item_keys.length)
  if (leftover.length) {
    warnings.push(`items the model did not group were put in "${OTHER_CATEGORY}": ${leftover.join(', ')}`)
    categories.push({ category: OTHER_CATEGORY, description: 'Behaviours the model did not place in a category.', item_keys: leftover })
  }
  return categories.map((category, i) => ({
    ...category,
    category: String(category.category || '').trim() || `Category ${i + 1}`,
    description: String(category.description || '').trim(),
  }))
}

async function writeSignals(client, { model, catalogue, category, items, options, think, log, warnings, signal }) {
  const keys = items.map((item) => item.key)
  const system = signalSystemPrompt(catalogue)
  const user = signalUserPrompt(category, items)
  const entry = { step: 'signals', category: category.category, system, user, attempts: [] }
  log.push(entry)
  let signals
  try {
    const { value } = await chatJson(client, {
      model, system, user, schema: signalSchema(keys), options, think, signal,
      check: (reply) => checkSignals(reply, keys, items),
      onAttempt: (attempt) => entry.attempts.push(attempt),
    })
    signals = value.signals
  } catch (error) {
    if (error.name === 'AbortError' || !error.lastValue?.signals?.length) throw error
    signals = error.lastValue.signals
    warnings.push(`signals for "${category.category}" still had problems after retries (${error.message}), repaired in code`)
  }

  // Keep a key in multiple signals if different notes support different actions.
  // Invalid or unrelated evidence never becomes a claimed source after a failed retry.
  const itemByKey = new Map(items.map((item) => [item.key, item]))
  signals = signals.map((entry) => {
    const noteIds = [...new Set(Array.isArray(entry.evidence_note_ids) ? entry.evidence_note_ids : [])]
    const itemKeys = [...new Set(Array.isArray(entry.item_keys) ? entry.item_keys : [])]
      .filter((key) => itemByKey.has(key) && noteIds.some((id) => itemByKey.get(key).note_ids.includes(id)))
    const allowed = new Set(itemKeys.flatMap((key) => itemByKey.get(key).note_ids))
    return { ...entry, item_keys: itemKeys, evidence_note_ids: noteIds.filter((id) => allowed.has(id)) }
  }).filter((entry) => entry.item_keys.length && entry.evidence_note_ids.length && String(entry.signal || '').trim() && Number(entry.importance_score) >= 1 && Number(entry.importance_score) <= 5)
  const used = new Set(signals.flatMap((entry) => entry.item_keys))
  const omitted = keys.filter((key) => !used.has(key))
  if (omitted.length) warnings.push(`no signal was written for these items in "${category.category}": ${omitted.join(', ')}`)
  const unassigned = items.reduce((total, item) => total + item.note_ids.filter((id) => !signals.some((entry) => entry.item_keys.includes(item.key) && entry.evidence_note_ids.includes(id))).length, 0)
  if (unassigned) warnings.push(`${unassigned} note-to-feature match(es) in "${category.category}" were not linked to a signal and are excluded from signal evidence counts`)
  return signals
}

function union(lists) {
  return [...new Set(lists.flat())]
}

// builds the model 2 handoff in the agreed format (see model1/contract/sample_signal_catalogue.json).
// counts and links are worked out here from the data, only the wording, grouping and scores come from the model
export function assembleSignalCatalogue({ categories, items, meta }) {
  const itemByKey = new Map(items.map((item) => [item.key, item]))
  let signalNumber = 0

  const output = categories
    .filter((category) => category.signals.length)
    .map((category, index) => {
      const signals = category.signals.map((signal) => {
        const used = signal.item_keys.map((key) => itemByKey.get(key))
        // Older callers can still assemble historical signals without per-signal IDs.
        const selectedNotes = Array.isArray(signal.evidence_note_ids) ? new Set(signal.evidence_note_ids) : null
        const records = used.flatMap((item) => (item.evidence_records || []).filter((record) => !selectedNotes || selectedNotes.has(record.note_id)))
        const facilitators = selectedNotes ? union(records.map((record) => [record.facilitator_id])) : union(used.map((item) => item.facilitator_ids))
        const recordings = selectedNotes ? union(records.map((record) => [record.recording_id])) : union(used.map((item) => item.recording_ids))
        const notes = selectedNotes ? union(records.map((record) => [record.note_id])) : union(used.map((item) => item.note_ids))
        const observations = selectedNotes ? records.map((record) => record.observation) : used.flatMap((item) => item.observations || [])
        return {
          signal: signal.signal.trim(),
          importance_score: Math.round(Math.min(5, Math.max(1, Number(signal.importance_score))) * 10) / 10,
          importance_rationale: String(signal.rationale || '').trim(),
          source_feature_ids: used.filter((item) => !item.is_new).map((item) => item.key),
          source_feature_links: used.filter((item) => item.linked_general_id).map((item) => ({ industry_feature_id: item.key, general_feature_id: item.linked_general_id, shared_note_count_in_run: item.related_features?.find((link) => link.feature_id === item.linked_general_id)?.shared_note_count ?? 0 })),
          is_new_candidate: used.every((item) => item.is_new),
          new_behaviours: used.filter((item) => item.is_new).map((item) => item.description),
          facilitator_count: facilitators.length,
          recording_count: recordings.length,
          note_count: notes.length,
          evidence_note_ids: notes,
          evidence_observations: observations,
          observation_summary: observationSummary(observations),
        }
      })

      // highest importance first, ties go to the signal more facilitators noticed
      signals.sort((a, b) => b.importance_score - a.importance_score
        || b.facilitator_count - a.facilitator_count
        || b.recording_count - a.recording_count
        || b.note_count - a.note_count)

      return {
        category_id: `CAT-${String(index + 1).padStart(2, '0')}`,
        category: category.category,
        signals: signals.map((signal, rankIndex) => {
          signalNumber += 1
          return { signal_id: `SIG-${String(signalNumber).padStart(3, '0')}`, signal: signal.signal, rank: rankIndex + 1, importance_score: signal.importance_score, ...signal }
        }),
      }
    })

  return {
    output_type: 'communication_signal_catalogue',
    version: '1.0',
    purpose: 'Support the development of an effective communication rubric',
    data_status: meta.dataStatus,
    score_description: `Importance rating from 1 to 5 assigned by the AI model (${meta.synthesisModel}) from facilitator annotation evidence`,
    review_status: 'pending_facilitator_review',
    categories: output,
    provenance: meta.provenance,
  }
}

// step 3: group the counted items into categories, then write ranked signals for each category
export async function synthesise(client, { model, catalogue, items, options, think, meta, progress = () => {}, signal }) {
  const log = []
  const warnings = []
  if (!items.length) {
    warnings.push('no features were found in the annotations, so the catalogue is empty')
    return { catalogue: assembleSignalCatalogue({ categories: [], items, meta }), log, warnings }
  }

  progress(`  grouping ${items.length} item(s) into categories...`)
  const groups = await groupItems(client, { model, catalogue, items, options, think, log, warnings, signal })
  const itemByKey = new Map(items.map((item) => [item.key, item]))
  const categories = []
  for (const group of groups) {
    const groupItemsList = group.item_keys.map((key) => itemByKey.get(key))
    progress(`  writing signals for "${group.category}" (${groupItemsList.length} item(s))...`)
    const signals = await writeSignals(client, { model, catalogue, category: group, items: groupItemsList, options, think, log, warnings, signal })
    categories.push({ category: group.category, description: group.description, signals })
  }
  return { catalogue: assembleSignalCatalogue({ categories, items, meta }), log, warnings, groups }
}
