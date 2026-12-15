// turns a researcher's review decisions into corrected tags, so the signals can be rebuilt from them.
// the run that was reviewed is never changed, the rebuild makes a new run from the corrected copy.
//
// decisions are saved per note:
//   features: { G044: 'keep' | 'remove' | 'change:G005' }   one entry per tag the model gave
//   possible: { G020: 'leave' | 'count' }                    the model's uncertain extra matches
//   new_behaviour: 'keep' | 'drop'                           a behaviour that is not in the excel
//   added: ['G010']                                          features the researcher adds themselves
// every decision is used in the rebuild, whether or not the note is ticked as reviewed.
// the tick means a person checked the whole note: anything left undecided on it counts as
// confirmed and is not flagged again. on an unticked note, undecided matches stay as the model gave them

const FEATURE_ID = /\b[A-Z]\d{3}\b/g

function nameOf(features, id) {
  const feature = features.get(id)
  return feature ? `${id} ${feature.name}` : id
}

// other features a tag could be: the model's possible matches for the note, features named in its
// doubt, and the linked general or industry version of the feature in the workbook.
// a suggestion can already be on the note, then changing to it merges the two
export function suggestedFeatures(tag, result, features) {
  const ids = []
  const add = (id) => { if (id && id !== tag.feature_id && features.has(id) && !ids.includes(id)) ids.push(id) }
  for (const possible of result?.possible_features || []) add(possible.feature_id)
  for (const id of String(tag.doubt || '').match(FEATURE_ID) || []) add(id)
  add(features.get(tag.feature_id)?.linked_general_id)
  for (const feature of features.values()) if (feature.linked_general_id === tag.feature_id) add(feature.id)
  return ids
}

// the note's own words stand in as the evidence for a feature the researcher adds
function noteEvidence(text) {
  return String(text || '').trim().slice(0, 300)
}

// applies the decisions for one note. confirmed is true when the note is ticked as reviewed.
// returns the corrected tag and a list of what changed
export function applyNoteReview(tag, edit = {}, features, { noteText = '', at = new Date().toISOString(), confirmed = false } = {}) {
  const changes = []
  const kept = []
  const used = new Set()

  for (const found of tag.features || []) {
    const chosen = edit.features?.[found.feature_id]
    const choice = chosen || 'keep'
    if (choice === 'remove') {
      changes.push(`Removed ${nameOf(features, found.feature_id)}`)
      continue
    }
    const target = choice.startsWith('change:') ? choice.slice(7) : found.feature_id
    const to = features.has(target) ? target : found.feature_id
    if (used.has(to)) {
      changes.push(`Merged ${nameOf(features, found.feature_id)} into ${nameOf(features, to)}`)
      continue
    }
    used.add(to)
    if (to === found.feature_id) {
      kept.push(chosen || confirmed ? { ...found, reviewed: { decision: 'kept' } } : found)
    } else {
      changes.push(`Changed ${nameOf(features, found.feature_id)} to ${nameOf(features, to)}`)
      // the model's confidence and doubt were about the old feature, so they move into the review record
      kept.push({ ...found, feature_id: to, confidence: null, doubt: '', reviewed: { decision: 'changed', from: found.feature_id, model_confidence: found.confidence ?? null, model_doubt: found.doubt || '' } })
    }
  }

  const possible = []
  for (const match of tag.possible_features || []) {
    const chosen = edit.possible?.[match.feature_id]
    const choice = chosen || 'leave'
    if (choice === 'count' && !used.has(match.feature_id) && features.has(match.feature_id)) {
      used.add(match.feature_id)
      kept.push({ feature_id: match.feature_id, evidence: match.evidence, evidence_verified: match.evidence_verified, confidence: null, doubt: '', reviewed: { decision: 'counted', from: 'possible match', model_doubt: match.doubt || '' } })
      changes.push(`Counted the possible match ${nameOf(features, match.feature_id)}`)
    } else if (choice !== 'count') {
      possible.push(chosen || confirmed ? { ...match, reviewed: { decision: 'left out' } } : match)
    }
  }

  for (const id of edit.added || []) {
    if (used.has(id) || !features.has(id)) continue
    used.add(id)
    kept.push({ feature_id: id, evidence: noteEvidence(noteText), evidence_verified: Boolean(noteEvidence(noteText)), confidence: null, doubt: '', reviewed: { decision: 'added' } })
    changes.push(`Added ${nameOf(features, id)}`)
  }

  const corrected = { ...tag, features: kept, possible_features: possible, reviewed: { at, confirmed } }
  if (tag.new_behaviour && edit.new_behaviour === 'keep') corrected.reviewed.new_behaviour_kept = true
  if (tag.new_behaviour && edit.new_behaviour === 'drop') {
    corrected.new_behaviour = ''
    for (const key of ['new_behaviour_occurrence', 'new_behaviour_view', 'new_behaviour_annotation_source']) delete corrected[key]
    corrected.reviewed.dropped_new_behaviour = tag.new_behaviour
    changes.push(`Dropped the new behaviour "${tag.new_behaviour}"`)
  }
  // a note with nothing left on it is no longer about a catalogue feature or a new behaviour
  if (!kept.length && !corrected.new_behaviour && tag.relevant !== false && changes.length) corrected.relevant = false
  return { tag: corrected, changes }
}

// applies the decisions on every note that has some, or is ticked as reviewed. tags is the run's tags by note id.
// returns the corrected tags (by note id) and every change, so the new run can show what was done
export function applyReviewEdits(tags, { reviewedIds = [], edits = {}, features, notesById = new Map(), at } = {}) {
  const corrected = { ...tags }
  const changes = []
  const ticked = new Set(reviewedIds)
  for (const noteId of new Set([...reviewedIds, ...Object.keys(edits)])) {
    const tag = tags[noteId]
    // a note the model could not read has nothing to correct, the rebuild reads it again
    if (!tag || tag.error) continue
    const result = applyNoteReview(tag, edits[noteId], features, { noteText: notesById.get(noteId)?.text || tag.text, at, confirmed: ticked.has(noteId) })
    corrected[noteId] = result.tag
    for (const change of result.changes) changes.push({ note_id: noteId, change })
  }
  return { tags: corrected, changes }
}
