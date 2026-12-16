import { chatJson } from './structured.js'
import { taggingSchema, taggingSystemPrompt, taggingUserPrompt } from './prompts.js'
import { normaliseOccurrence, normaliseView } from './observations.js'

function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’'"`“”.,;:!?()[\]…-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function trigrams(text) {
  const compact = text.replace(/\s/g, '')
  const grams = new Set()
  for (let i = 0; i + 3 <= compact.length; i += 1) grams.add(compact.slice(i, i + 3))
  return grams
}

// checks that the evidence the model quoted really comes from the note.
// works on characters, not words, so it also works for thai which has no spaces
export function evidenceInNote(evidence, noteText) {
  const quote = normalise(evidence)
  const note = normalise(noteText)
  if (!quote) return false
  if (note.includes(quote)) return true
  const quoteGrams = trigrams(quote)
  if (quoteGrams.size < 3) return false
  const noteGrams = trigrams(note)
  let found = 0
  quoteGrams.forEach((gram) => { if (noteGrams.has(gram)) found += 1 })
  return found / quoteGrams.size >= 0.8
}

// light checks the schema cannot express
export function checkTagReply(reply, featureIds) {
  const problems = []
  if (!Array.isArray(reply?.features)) return ['"features" must be a list']
  reply.features.forEach((tag, i) => {
    if (!featureIds.has(tag.feature_id)) problems.push(`features[${i}].feature_id "${tag.feature_id}" is not in the catalogue`)
    if (!String(tag.evidence || '').trim()) problems.push(`features[${i}].evidence is empty, copy the words from the note`)
  })
  const selected = new Set(reply.features.map((tag) => tag.feature_id))
  for (const [i, tag] of (reply.possible_features || []).entries()) {
    if (!featureIds.has(tag.feature_id)) problems.push(`possible_features[${i}].feature_id is not in the catalogue`)
    if (!String(tag.evidence || '').trim()) problems.push(`possible_features[${i}].evidence is empty`)
    if (!String(tag.doubt || '').trim()) problems.push(`possible_features[${i}].doubt must explain the uncertainty`)
    if (selected.has(tag.feature_id)) problems.push(`${tag.feature_id} cannot be both a confirmed and possible feature`)
    selected.add(tag.feature_id)
  }
  if (String(reply.new_behaviour || '').trim()) {
    if (reply.new_behaviour_occurrence === 'not_applicable') problems.push('new_behaviour_occurrence must describe the new behaviour')
    if (reply.new_behaviour_view === 'not_applicable') problems.push('new_behaviour_view must describe the new behaviour')
  }
  return problems
}

// tidies one reply: one tag per feature, evidence checked against the note
export function cleanTagReply(reply, note) {
  const seen = new Set()
  const features = []
  for (const tag of reply.features) {
    if (seen.has(tag.feature_id)) continue
    seen.add(tag.feature_id)
    features.push({ ...tag, evidence: String(tag.evidence).trim(), doubt: String(tag.doubt || '').trim(), evidence_verified: evidenceInNote(tag.evidence, note.text) })
  }
  const possibleFeatures = []
  for (const tag of reply.possible_features || []) {
    if (seen.has(tag.feature_id)) continue
    seen.add(tag.feature_id)
    possibleFeatures.push({ ...tag, evidence: String(tag.evidence || '').trim(), doubt: String(tag.doubt || '').trim(), requires_review: tag.requires_review === true, evidence_verified: evidenceInNote(tag.evidence, note.text) })
  }
  const newBehaviour = String(reply.new_behaviour || '').trim()
  return {
    features,
    possible_features: possibleFeatures,
    new_behaviour: newBehaviour,
    ...(newBehaviour ? { new_behaviour_occurrence: normaliseOccurrence(reply.new_behaviour_occurrence), new_behaviour_view: normaliseView(reply.new_behaviour_view) } : {}),
    // a note with tags or a new behaviour is relevant, whatever the model said
    relevant: Boolean(reply.relevant) || features.length > 0 || possibleFeatures.length > 0 || newBehaviour !== '',
  }
}

// a run that was stopped throws this, the notes tagged so far are kept by the caller
export function stoppedError() {
  return Object.assign(new Error('Stopped'), { name: 'AbortError' })
}

export async function tagNotes(client, { model, catalogue, notes, options, think, done = new Map(), onResult, signal }) {
  const featureIds = catalogue.features.map((feature) => feature.id)
  const idSet = new Set(featureIds)
  const system = taggingSystemPrompt(catalogue)
  const schema = taggingSchema(featureIds)
  const results = []

  for (const [index, note] of notes.entries()) {
    if (done.has(note.note_id)) {
      results.push(done.get(note.note_id))
      continue
    }
    if (signal?.aborted) throw stoppedError()
    const attempts = []
    const base = {
      note_id: note.note_id,
      recording_id: note.recording_id,
      facilitator_id: note.facilitator_id,
      timestamp_seconds: note.timestamp_seconds,
      text: note.text,
    }
    let result
    try {
      const { value } = await chatJson(client, {
        model, system, user: taggingUserPrompt(note), schema, options, think, signal,
        check: (reply) => checkTagReply(reply, idSet),
        onAttempt: (attempt) => attempts.push(attempt),
      })
      result = { ...base, ...cleanTagReply(value, note), attempts }
    } catch (error) {
      if (error.name === 'AbortError' || error.name === 'ProviderError') throw error
      result = { ...base, features: [], new_behaviour: '', relevant: null, error: error.message, attempts }
    }
    results.push(result)
    onResult?.(result, index, notes.length)
  }
  return { results, system, schema }
}
