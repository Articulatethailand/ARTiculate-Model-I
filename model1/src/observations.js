// An observation describes the source behaviour, not whether the desired signal was met.
// Missing fields in older runs are kept as not_recorded rather than guessed from note text.
const OCCURRENCES = new Set(['present', 'absent', 'unclear'])
const VIEWS = new Set(['positive', 'negative', 'neutral', 'unclear'])

export function normaliseOccurrence(value) { return OCCURRENCES.has(value) ? value : 'not_recorded' }
export function normaliseView(value) { return VIEWS.has(value) ? value : 'not_recorded' }

export function featureObservation(noteId, tag) {
  return {
    note_id: noteId,
    source_type: 'catalogue_feature',
    feature_id: tag.feature_id,
    occurrence: normaliseOccurrence(tag.occurrence),
    facilitator_view: normaliseView(tag.facilitator_view),
    interpretation_source: OCCURRENCES.has(tag.occurrence) || VIEWS.has(tag.facilitator_view) ? 'model' : 'not_recorded',
    evidence_verified: typeof tag.evidence_verified === 'boolean' ? tag.evidence_verified : null,
  }
}

export function newBehaviourObservation(result) {
  return {
    note_id: result.note_id,
    source_type: 'new_behaviour',
    behaviour: result.new_behaviour,
    occurrence: normaliseOccurrence(result.new_behaviour_occurrence),
    facilitator_view: normaliseView(result.new_behaviour_view),
    interpretation_source: result.new_behaviour_annotation_source === 'manual_example' ? 'manual_example' : OCCURRENCES.has(result.new_behaviour_occurrence) || VIEWS.has(result.new_behaviour_view) ? 'model' : 'not_recorded',
    // A new behaviour is supported by the original note; it has no separately verified quote.
    evidence_verified: null,
  }
}

// The bundled synthetic example can include explicitly labelled manual annotations
// without changing what the original model recorded in its saved tags.
export function withExampleInterpretations(example) {
  const tags = { ...example.tags }
  for (const [noteId, annotation] of Object.entries(example.manual_example_interpretations || {})) {
    if (tags[noteId]?.new_behaviour) tags[noteId] = { ...tags[noteId], ...annotation }
  }
  return { ...example, tags }
}

// Count distinct notes per value. A note with several observations may belong to more than one group.
export function observationSummary(observations) {
  const count = (field, values) => Object.fromEntries(values.map((value) => [value, new Set(observations.filter((entry) => entry[field] === value).map((entry) => entry.note_id)).size]))
  return {
    note_count: new Set(observations.map((entry) => entry.note_id)).size,
    facilitator_view: count('facilitator_view', ['positive', 'negative', 'neutral', 'unclear', 'not_recorded']),
    occurrence: count('occurrence', ['present', 'absent', 'unclear', 'not_recorded']),
  }
}

// Older results lack this metadata in their signal catalogue. Reconstruct only what was
// actually saved in their tags; never guess missing sentiment from the annotation text.
export function withObservationEvidence(catalogue, tags = {}) {
  if (!catalogue?.categories) return catalogue
  return {
    ...catalogue,
    categories: catalogue.categories.map((category) => ({
      ...category,
      signals: category.signals.map((signal) => {
        if (Array.isArray(signal.evidence_observations)) return signal
        const evidence = []
        for (const noteId of signal.evidence_note_ids || []) {
          const tag = tags[noteId]
          if (!tag) continue
          for (const feature of tag.features || []) {
            if ((signal.source_feature_ids || []).includes(feature.feature_id) && feature.evidence_verified !== false) evidence.push(featureObservation(noteId, feature))
          }
          if (tag.new_behaviour && (signal.new_behaviours || []).includes(tag.new_behaviour)) evidence.push(newBehaviourObservation({ ...tag, note_id: noteId }))
        }
        // If there are no tags, the original result doesn't contain enough information.
        if (!evidence.length) return signal
        const covered = new Set(evidence.map((entry) => entry.note_id))
        const summary = { ...observationSummary(evidence), unrecorded_note_count: (signal.evidence_note_ids || []).filter((id) => !covered.has(id)).length }
        return { ...signal, evidence_observations: evidence, observation_summary: summary }
      }),
    })),
  }
}
