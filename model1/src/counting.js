// step 2 (plain code, no model): count how often each feature was noticed in the annotations
import { featureObservation, newBehaviourObservation } from './observations.js'

function emptyCounts() {
  return { notes: 0, events: 0, facilitators: 0, recordings: 0, present: 0, absent: 0, occurrence_unclear: 0, occurrence_not_recorded: 0, positive: 0, negative: 0, neutral: 0, view_unclear: 0, view_not_recorded: 0 }
}

// tags for the same feature in the same recording that are close in time (from any facilitator)
// are treated as one event, so one moment noted by three facilitators counts once
function countEvents(tags, windowSeconds) {
  const byRecording = new Map()
  for (const tag of tags) {
    if (!byRecording.has(tag.recording_id)) byRecording.set(tag.recording_id, [])
    byRecording.get(tag.recording_id).push(tag.timestamp_seconds)
  }
  let events = 0
  for (const times of byRecording.values()) {
    times.sort((a, b) => a - b)
    let last = -Infinity
    for (const time of times) {
      if (time - last > windowSeconds) events += 1
      last = time
    }
  }
  return events
}

// picks up to `limit` example quotes, from different facilitators first
function pickExamples(tags, limit) {
  const examples = []
  const usedFacilitators = new Set()
  for (const tag of tags) {
    if (examples.length >= limit) break
    if (usedFacilitators.has(tag.facilitator_id)) continue
    usedFacilitators.add(tag.facilitator_id)
    examples.push(tag)
  }
  for (const tag of tags) {
    if (examples.length >= limit) break
    if (!examples.includes(tag)) examples.push(tag)
  }
  return examples.map((tag) => tag.evidence)
}

export function summariseTags(tags) {
  const counts = emptyCounts()
  counts.notes = new Set(tags.map((tag) => tag.note_id)).size
  counts.facilitators = new Set(tags.map((tag) => tag.facilitator_id)).size
  counts.recordings = new Set(tags.map((tag) => tag.recording_id)).size
  for (const tag of tags) {
    if (['present', 'absent'].includes(tag.occurrence)) counts[tag.occurrence] += 1
    else counts[tag.occurrence === 'unclear' ? 'occurrence_unclear' : 'occurrence_not_recorded'] += 1
    if (['positive', 'negative', 'neutral'].includes(tag.facilitator_view)) counts[tag.facilitator_view] += 1
    else counts[tag.facilitator_view === 'unclear' ? 'view_unclear' : 'view_not_recorded'] += 1
  }
  return counts
}

// builds one item per feature that was noticed, plus one item per new behaviour.
// tags whose evidence could not be found in the note are left out and reported separately
export function countFeatures(results, catalogue, { eventWindowSeconds = 20, exampleLimit = 3 } = {}) {
  const byId = new Map(catalogue.features.map((feature) => [feature.id, feature]))
  const tagsByFeature = new Map()
  const unverified = []

  for (const result of results) {
    for (const tag of result.features || []) {
      const row = {
        ...tag,
        note_id: result.note_id,
        recording_id: result.recording_id,
        facilitator_id: result.facilitator_id,
        timestamp_seconds: result.timestamp_seconds,
      }
      // a tag a person kept or added during review counts, even if the model's quote was off
      if (!tag.evidence_verified && !tag.reviewed) {
        unverified.push(row)
        continue
      }
      if (!tagsByFeature.has(tag.feature_id)) tagsByFeature.set(tag.feature_id, [])
      tagsByFeature.get(tag.feature_id).push(row)
    }
  }

  const items = []
  for (const feature of catalogue.features) {
    const tags = tagsByFeature.get(feature.id)
    if (!tags) continue
    tags.sort((a, b) => a.recording_id.localeCompare(b.recording_id) || a.timestamp_seconds - b.timestamp_seconds)
    const counts = summariseTags(tags)
    counts.events = countEvents(tags, eventWindowSeconds)
    items.push({
      key: feature.id,
      is_new: false,
      name: feature.name,
      description: feature.behaviour,
      source_category: byId.get(feature.id).category,
      linked_general_id: feature.linked_general_id || null,
      research_basis: feature.research_basis,
      competency_ids: feature.competency_ids,
      lg_ids: feature.lg_ids,
      counts,
      note_ids: [...new Set(tags.map((tag) => tag.note_id))],
      facilitator_ids: [...new Set(tags.map((tag) => tag.facilitator_id))],
      recording_ids: [...new Set(tags.map((tag) => tag.recording_id))],
      examples: pickExamples(tags, exampleLimit),
      observations: tags.map((tag) => featureObservation(tag.note_id, tag)),
      evidence_records: tags.map((tag) => ({ note_id: tag.note_id, facilitator_id: tag.facilitator_id, recording_id: tag.recording_id, evidence: tag.evidence || '', observation: featureObservation(tag.note_id, tag) })),
    })
  }

  // new behaviours are kept one per note, the grouping and signal steps can merge similar ones
  const newResults = results.filter((result) => result.new_behaviour)
  newResults.forEach((result, i) => {
    const observation = newBehaviourObservation(result)
    const counts = summariseTags([{ ...observation, facilitator_id: result.facilitator_id, recording_id: result.recording_id }])
    counts.events = 1
    items.push({
      key: `NEW-${String(i + 1).padStart(2, '0')}`,
      is_new: true,
      name: 'New behaviour',
      description: result.new_behaviour,
      source_category: null,
      research_basis: null,
      competency_ids: [],
      lg_ids: [],
      counts,
      note_ids: [result.note_id],
      facilitator_ids: [result.facilitator_id],
      recording_ids: [result.recording_id],
      examples: [result.text],
      observations: [observation],
      evidence_records: [{ note_id: result.note_id, facilitator_id: result.facilitator_id, recording_id: result.recording_id, evidence: result.text || result.new_behaviour, observation }],
    })
  })

  // A general and industry tag can share a note. Expose the overlap to synthesis;
  // the existence of a link alone does not mean every note describes the same event.
  const itemByKey = new Map(items.map((item) => [item.key, item]))
  for (const item of items) item.related_features = []
  for (const item of items) {
    const general = itemByKey.get(item.linked_general_id)
    if (!general) continue
    const generalNotes = new Set(general.note_ids)
    const shared = item.note_ids.filter((id) => generalNotes.has(id)).length
    item.related_features.push({ feature_id: general.key, shared_note_count: shared })
    general.related_features.push({ feature_id: item.key, shared_note_count: shared })
  }

  return {
    items,
    unverified_tags: unverified,
    totals: {
      notes: results.length,
      notes_with_features: results.filter((result) => result.features?.length).length,
      irrelevant_notes: results.filter((result) => result.relevant === false).length,
      failed_notes: results.filter((result) => result.error).length,
      new_behaviours: newResults.length,
      verified_tags: [...tagsByFeature.values()].reduce((sum, tags) => sum + tags.length, 0),
      unverified_tags: unverified.length,
      features_noticed: tagsByFeature.size,
    },
  }
}
