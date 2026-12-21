// finds the tags a person should check, and says why.
// the model's own confidence is not enough on its own (in testing it said "high" even when wrong),
// so a note is also flagged when a second request reads it differently

function nameOf(features, id) {
  const feature = features.get(id)
  return feature ? `${id} ${feature.name}` : id
}

// an industry feature and the general feature it is linked to in the workbook count as the same thing
function sameThing(features, id) {
  return features.get(id)?.linked_general_id || id
}

function describeList(features, ids) {
  return ids.map((id) => nameOf(features, id)).join(', ')
}

// compares the main reading of a note with the second opinion and explains any difference
function disagreement(features, main, second) {
  if (!second || second.error) return null
  const mainOff = main.relevant === false
  const secondOff = second.relevant === false
  if (mainOff && secondOff) return null
  if (secondOff && !mainOff) return 'A second check thought this note is not about the adviser\'s communication.'
  if (mainOff && !secondOff) return `A second check tagged ${describeList(features, second.features.map((f) => f.feature_id)) || 'a behaviour'} although this note was marked off-topic.`

  const mainIds = main.features.map((f) => f.feature_id)
  const secondIds = second.features.map((f) => f.feature_id)
  const mainKeys = new Set(mainIds.map((id) => sameThing(features, id)))
  const secondKeys = new Set(secondIds.map((id) => sameThing(features, id)))
  const onlyMain = mainIds.filter((id) => !secondKeys.has(sameThing(features, id)))
  const onlySecond = secondIds.filter((id) => !mainKeys.has(sameThing(features, id)))
  if (!onlyMain.length && !onlySecond.length) return null
  if (!secondIds.length) return 'A second check found nothing to tag in this note.'
  if (onlyMain.length && onlySecond.length) return `A second check tagged ${describeList(features, onlySecond)} instead of ${describeList(features, onlyMain)}.`
  if (onlySecond.length) return `A second check also found ${describeList(features, onlySecond)}.`
  return `A second check did not find ${describeList(features, onlyMain)}.`
}

// one entry per note that needs a look, with every reason found for it.
// results: the main tags, checks: the second opinion by note id (optional), features: feature id to feature
export function findReviewItems(results, checks = {}, features = new Map()) {
  const items = []
  for (const result of results) {
    const reasons = []
    if (result.error) {
      reasons.push({ kind: 'failed', text: `The model could not read this note: ${result.error}` })
    } else if (result.reviewed?.confirmed) {
      // a person checked the whole note and the run was rebuilt from their decisions
    } else {
      for (const tag of result.features || []) {
        // a match a person kept, changed or added is settled
        if (tag.reviewed) continue
        // A medium-confidence match keeps its explanation without requiring review.
        // Evidence verification and all other review checks still apply.
        if (tag.confidence !== 'medium') {
          if (tag.doubt) reasons.push({ kind: 'doubt', feature_id: tag.feature_id, text: `Unsure about ${nameOf(features, tag.feature_id)}: ${tag.doubt}` })
          else if (tag.confidence && tag.confidence !== 'high') reasons.push({ kind: 'doubt', feature_id: tag.feature_id, text: `The model had ${tag.confidence} confidence in ${nameOf(features, tag.feature_id)}.` })
        }
        if (tag.evidence_verified === false) reasons.push({ kind: 'quote', feature_id: tag.feature_id, text: `The quote given for ${nameOf(features, tag.feature_id)} ("${tag.evidence}") is not in the note, so this tag was left out of the counts.` })
      }
      const possible = result.possible_features || []
      for (const tag of possible) {
        if (tag.reviewed) continue
        const isConcern = features.get(tag.feature_id)?.category === 'Concerns'
        if (tag.requires_review || isConcern || (!(result.features || []).length && !result.new_behaviour)) {
          reasons.push({ kind: 'possible', feature_id: tag.feature_id, text: `Possible ${nameOf(features, tag.feature_id)} needs review: ${tag.doubt}` })
        }
      }
      if (result.new_behaviour && !result.reviewed?.new_behaviour_kept) reasons.push({ kind: 'new', text: `Describes something not in the Excel: ${result.new_behaviour}` })
      const differs = disagreement(features, result, checks[result.note_id])
      if (differs) reasons.push({ kind: 'second_opinion', text: differs, second_opinion: (checks[result.note_id].features || []).map((f) => f.feature_id) })
    }
    if (reasons.length) {
      items.push({
        note_id: result.note_id,
        recording_id: result.recording_id,
        facilitator_id: result.facilitator_id,
        timestamp_seconds: result.timestamp_seconds,
        feature_ids: (result.features || []).map((f) => f.feature_id),
        reasons,
      })
    }
  }
  return items
}

export function summariseReview(items, notesTotal, checked) {
  const byKind = {}
  for (const item of items) for (const reason of item.reasons) byKind[reason.kind] = (byKind[reason.kind] || 0) + 1
  return { notes_flagged: items.length, notes_total: notesTotal, second_opinion_used: Boolean(checked), reasons: byKind }
}

// marks each signal whose supporting notes were flagged, so model 2 and reviewers can see the doubt
export function attachReview(catalogue, items, summary) {
  const byNote = new Map(items.map((item) => [item.note_id, item]))
  const categories = catalogue.categories.map((category) => ({
    ...category,
    signals: category.signals.map((signal) => {
      const reasons = []
      for (const noteId of signal.evidence_note_ids || []) {
        const item = byNote.get(noteId)
        if (!item) continue
        for (const reason of item.reasons) {
          // a reason about one feature only matters to the signal built from that feature
          if (reason.kind !== 'possible' && reason.feature_id && !(signal.source_feature_ids || []).includes(reason.feature_id)) continue
          reasons.push({ note_id: noteId, kind: reason.kind, reason: reason.text })
        }
      }
      return { ...signal, needs_review: reasons.length > 0, review_reasons: reasons }
    }),
  }))
  return { ...catalogue, review_summary: summary, categories }
}
