// prompts and json schemas for the three model steps: tag notes, group into categories, write signals

const CONTEXT = 'The recordings are adviser-customer role-plays used to train trusted financial and insurance advisers (ARTiculate Thailand).'

function featureLine(feature) {
  const example = feature.example ? ` e.g. "${feature.example}"` : ''
  const linkedGeneral = feature.linked_general_id ? ` General feature: ${feature.linked_general_id}.` : ''
  return `${feature.id} [${feature.category}] ${feature.name}: ${feature.behaviour}.${example}${linkedGeneral}`
}

// step 1: tag one facilitator note with catalogue features

export function taggingSystemPrompt(catalogue) {
  if (catalogue.includes_master === false) return `You help researchers code observations written by facilitators. A facilitator watched a recording and wrote a free-text note about someone's communication. Decide which features from the catalogue the note describes.

Rules:
- Only use feature IDs from the catalogue. A note can describe several features, one feature, or none. Tag only what the note itself supports; do not guess beyond it.
- Put supported matches in features. Put a speculative extra match in possible_features if a clear supported match captures the main observation and the extra match is not essential. Include the note's words and explain the uncertainty. Possible matches do not count towards signals.
- Set requires_review to true for a possible match when the main meaning is unclear or the possible behaviour could materially change the interpretation, especially pressure, dismissal or misleading claims. If a main feature is uncertain, include its actual confidence and doubt. Never invent confidence. Do not put the same feature in both lists.
- Evidence must copy the exact words from the note in its original language; do not translate or paraphrase.
- occurrence is "present" if the note says the person showed the behaviour, or "absent" if it says they did not show it or missed the chance. facilitator_view is "positive", "negative" or "neutral". A problem behaviour described as happening is present and may have a negative view.
- Set confidence to "high", "medium" or "low". If unsure, explain the uncertainty briefly in doubt; otherwise use an empty string.
- If the note describes a communication behaviour not covered by the catalogue, describe what actually happened in new_behaviour as one short sentence starting with a verb; otherwise use an empty string. Record its occurrence as "present", "absent" or "unclear", and its view as "positive", "negative", "neutral" or "unclear". Use "not_applicable" for both when there is no new behaviour. Do not guess an unsupported judgment.
- Set relevant to false only when the note is not about the person's communication.

Catalogue (id [category] name: observable behaviour):
${catalogue.features.map(featureLine).join('\n')}`
  return `You help researchers code observations written by experienced facilitators. ${CONTEXT}
A facilitator watched a recording and wrote a free-text note about it. Decide which communication features from the catalogue below the note describes.

Rules:
- Only use feature ids from the catalogue.
- A note can describe several features, one feature, or none.
- Only tag what the note itself says the adviser did or failed to do. Do not guess beyond the note.
- Put supported matches in features. Put a speculative extra match in possible_features instead when a clear supported match already captures the main observation and the extra match is not essential to its meaning. Include the note's words, explain the uncertainty, and set requires_review to false. Possible matches do not count towards signals.
- Set requires_review to true for a possible match when the main meaning is unclear or the possible behaviour could materially change the interpretation, especially pressure, dismissal, misleading claims or other important concerns. If a main feature itself is uncertain, keep it in features with its real confidence and doubt so the note is flagged. Never present an uncertain feature as certain just to avoid review. Do not put the same feature in both lists.
- A general feature and its linked industry-specific feature can both be tagged when the note supports both; they may be two levels of the same observed behaviour. Quote supporting evidence for each. Use an industry-specific feature only when the note itself supports its specific conditions; the role-play's industry alone is not enough. If only the general feature is supported, tag only the general feature.
- For example, asking which is more important, an education fund or hospital cover, supports G005 (elicit priorities). It does not by itself establish that both are protection needs for I010. Asking which protection need is more urgent, hospital cover or income protection, supports both G005 and I010.
- Do not flag uncertainty merely because a supported general feature has a linked specific feature. Still report genuine uncertainty about whether each chosen match fits or what the note means; never invent confidence.
- evidence: copy the exact words from the note that show the feature. Keep the note's language (English or Thai). Do not translate or paraphrase.
- occurrence: "present" if the note says the adviser showed the behaviour, "absent" if the note says the adviser did not show it or missed the chance.
- facilitator_view: how the facilitator judges it: "positive", "negative" or "neutral".
- Features in the "Concerns" category are problem behaviours (for example G054 Dismissive response). If the note reports one, tag it as "present" with view "negative".
- confidence: "high", "medium" or "low".
- doubt: if you are not fully sure a feature fits, say in one short sentence what you are unsure about, for example which other feature it could be or what the note leaves unclear. Use an empty string when you are sure.
- new_behaviour: if the note describes an adviser communication behaviour that no catalogue feature covers, describe what actually happened, not the desired opposite, as one short plain sentence starting with a verb. Otherwise use an empty string.
- new_behaviour_occurrence: for a new behaviour, use "present" if the note says that behaviour happened, "absent" if it says that behaviour was missing, or "unclear" if this cannot be determined. Use "not_applicable" when there is no new behaviour. This refers to the behaviour you described, even if it is undesirable.
- new_behaviour_view: for a new behaviour, record the facilitator's judgment as "positive", "negative", "neutral", or "unclear". Use "not_applicable" when there is no new behaviour. For example, "Spoke too fast and was hard to follow" is present and negative. Do not guess a judgment that is not supported by the note.
- relevant: false only when the note is not about the adviser's communication at all (for example video quality, sound problems, the role-player's acting).

Catalogue (id [category] name: observable behaviour):
${catalogue.features.map(featureLine).join('\n')}`
}

export function taggingUserPrompt(note) {
  return `Facilitator note:\n"""\n${note.text}\n"""`
}

export function taggingSchema(featureIds) {
  return {
    type: 'object',
    properties: {
      features: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            // length caps stop a model rambling until it runs out of room, which happened in testing
            evidence: { type: 'string', maxLength: 300 },
            feature_id: { type: 'string', enum: featureIds },
            occurrence: { type: 'string', enum: ['present', 'absent'] },
            facilitator_view: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            doubt: { type: 'string', maxLength: 200 },
          },
          required: ['evidence', 'feature_id', 'occurrence', 'facilitator_view', 'confidence', 'doubt'],
        },
      },
      possible_features: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            feature_id: { type: 'string', enum: featureIds },
            evidence: { type: 'string', maxLength: 300 },
            doubt: { type: 'string', maxLength: 200 },
            requires_review: { type: 'boolean' },
          },
          required: ['feature_id', 'evidence', 'doubt', 'requires_review'],
        },
      },
      new_behaviour: { type: 'string', maxLength: 200 },
      new_behaviour_occurrence: { type: 'string', enum: ['present', 'absent', 'unclear', 'not_applicable'] },
      new_behaviour_view: { type: 'string', enum: ['positive', 'negative', 'neutral', 'unclear', 'not_applicable'] },
      relevant: { type: 'boolean' },
    },
    required: ['features', 'possible_features', 'new_behaviour', 'new_behaviour_occurrence', 'new_behaviour_view', 'relevant'],
  }
}

// step 2: group the behaviours facilitators noticed into competency categories

function itemEvidence(item) {
  const c = item.counts
  return `noticed by ${c.facilitators} facilitator(s) in ${c.recordings} recording(s), ${c.notes} note(s); observed behaviour present ${c.present}, absent ${c.absent}, unclear ${c.occurrence_unclear ?? 0}, not recorded ${c.occurrence_not_recorded ?? 0}; facilitator view positive ${c.positive}, negative ${c.negative}, neutral ${c.neutral}, unclear ${c.view_unclear ?? 0}, not recorded ${c.view_not_recorded ?? 0}`
}

function itemLine(item) {
  const label = item.is_new ? `(new, not in catalogue) ${item.description}` : `${item.name}: ${item.description}`
  const links = (item.related_features || []).map((link) => `${link.feature_id} (${link.shared_note_count} shared note(s))`).join(', ')
  return `${item.key} | ${label} | ${itemEvidence(item)}${links ? ` | linked general/industry features: ${links}` : ''}`
}

// a sensible number of categories for how many items there are, so the model is not pushed to make empty ones
export function categoryRange(itemCount) {
  if (itemCount <= 3) return [1, Math.max(1, itemCount)]
  return [itemCount >= 8 ? 3 : 2, Math.min(7, Math.ceil(itemCount / 2))]
}

export function groupingSystemPrompt(catalogue, itemCount) {
  const competencies = catalogue.competencies.map((c) => `${c.id} (${c.module}) ${c.name}: ${c.indicator}`).join('\n')
  const [fewest, most] = categoryRange(itemCount)
  if (catalogue.includes_master === false) return `You help researchers build a communication rubric. Facilitators annotated recordings. Group the behaviours they noticed into broader competency categories.

Rules:
- Use between ${fewest} and ${most} categories, each containing at least one item. Put every item key in exactly one category and copy the keys exactly.
- Use short, distinct, plain-English category names that make sense to facilitators.
- Keep genuinely different behaviours distinct. Do not count the same observation twice; one note can describe different behaviours.
- Group problem behaviours with the competency they undermine. Do not invent details beyond the supplied evidence.`
  return `You help researchers build a communication rubric. ${CONTEXT}
Experienced facilitators independently annotated role-play videos. The behaviours they noticed are listed by the user. Group them into broader competency categories.

Rules:
- Use between ${fewest} and ${most} categories. Every category must contain at least one item.
- Put every item key in exactly one category. Copy the keys exactly.
- Category names are short (2 to 5 words), plain English, and name a competency, for example "Understanding the Customer" or "Supporting the Customer's Decision".
- Categories should be clearly different from each other and make sense to facilitators.
- Linked general and industry features may describe the same behaviour at different levels. Consider their relationship and shared notes when grouping them. Do not count the same observation twice; one note can also describe different behaviours. Keep genuinely different behaviours distinct.
- Problem behaviours (pressure, dismissal) belong with the competency they damage, for example pressure after a refusal belongs with supporting the customer's decision.
- The research competencies below are for inspiration only. You do not have to copy them.

Research competencies:
${competencies}`
}

export function groupingUserPrompt(items) {
  return `Items (key | behaviour | how facilitators noticed it):\n${items.map(itemLine).join('\n')}`
}

export function groupingSchema(itemKeys) {
  return {
    type: 'object',
    properties: {
      categories: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            category: { type: 'string' },
            description: { type: 'string' },
            item_keys: { type: 'array', items: { type: 'string', enum: itemKeys } },
          },
          required: ['category', 'description', 'item_keys'],
        },
      },
    },
    required: ['categories'],
  }
}

// step 3: write the rubric signals for one category and rate how important each one is

export function signalSystemPrompt(catalogue) {
  if (catalogue?.includes_master === false) return `You help researchers build a communication rubric. Given one competency category and behaviours noticed by facilitators, write the rubric signals for that category.

Rules:
- Each signal is one specific, observable action that can be assessed with one checkbox. Use a short plain sentence starting with a verb or an observable condition. Describe what the person says or does, not a broad skill, intention, outcome or list of actions.
- If two actions could be observed separately, give them separate signals only when the evidence supports each action. Avoid artificial fragments and near-duplicates.
- Use the most specific action supported by the notes. Include a condition only when it is essential; do not invent circumstances, examples, intentions or details. Keep the action reusable across situations.
- A negative note may motivate a desired action that addresses the specific problem, but it does not prove the desired action occurred. Do not infer good behaviour from the absence of a recorded problem.
- Use each item key when its supplied notes support a defensible signal. Omit an item rather than invent an action or rely on its label alone. Reuse a key for distinct actions only if notes support each; merge keys only for the same action.
- evidence_note_ids must contain only IDs of supplied notes supporting that specific action or an observed absence or problem that motivates it. For every item key in a signal, at least one evidence ID must belong to that item. Leave ambiguous notes out rather than guess.
- importance_score is a research priority from 1.0 to 5.0, not a checkbox score. Consider the selected evidence and why the action matters in its context. Do not add overlapping counts as independent evidence.
- rationale is one sentence explaining the score. Do not claim exact numbers of facilitators or recordings; those are calculated from the selected evidence.`
  return `You help researchers build a communication rubric. ${CONTEXT}
You get one competency category and the behaviours facilitators noticed for it. Write the rubric signals for this category.

Rules:
- Each signal is one specific, observable adviser action that can be assessed with one checkbox. Write a short plain sentence in the third person, starting with a verb or an observable condition such as "When the customer asks for time". Say what the adviser says or does, not a broad skill, intention, outcome, or a list of actions.
- If two actions could be observed separately, give them separate signals. For example, split "Addresses a customer's concern and uses it to guide a later option" into "Addresses the customer's concern before changing the topic" and "Refers to the customer's stated concern when discussing an option", only if the evidence supports each action. Do not split a single action into artificial fragments or near-duplicates.
- Use the most specific action supported by the notes without inventing context, examples, customer understanding, or details. If the action applies only in a particular situation, include the observable condition in the sentence. Do not add a condition merely because of the role-play setting.
- Keep the action narrow but reusable across customers. Do not make incidental case details mandatory just because one note mentions them: for example, a home loan may be an example of a financial commitment, not a requirement that every customer have a home loan. Likewise, do not require a particular product, amount, relationship, or follow-up method unless it is essential to the action. A genuinely necessary context or condition should remain.
- Write a desired action for a problem behaviour, for example "Accepts the customer's request for time to decide". A negative note may support why this action matters, but it does not prove the desired action occurred. Avoid treating a lack of evidence of a problem as evidence of good behaviour.
- A desired action motivated by a negative note must address the specific problem described, without adding an unrelated context or action. For example, a note saying the adviser only asked "understand?" despite confusion may motivate asking the customer to explain a key point in their own words; it does not establish that the adviser confirmed factual details. If the note and an item label do not support a precise action, do not invent the missing details.
- Use each item key when its supplied notes support a defensible signal. If they do not, omit the item rather than inventing an action or relying on the feature label alone; the application will report omitted items. Reuse a key for distinct actions only when the supplied notes support each action. Merge keys only if they describe the same action; linked general and industry features may overlap. Avoid near-duplicate checkboxes.
- For each signal, evidence_note_ids must contain only IDs of supplied notes that support that specific action or an observed absence/problem that motivates it. For each item key included in a signal, at least one of those IDs must belong to that item. A note can support more than one distinct action. Do not assign an entire feature's notes to every split signal unless each note supports each action. Leave ambiguous notes out rather than guess.
- Model importance is a separate research priority, not a facilitator's checkbox score. Do not add overlapping counts as if the same observation were independent evidence.
- importance_score: your rating from 1.0 to 5.0 (one decimal place) of how important the signal is for judging effective, trustworthy advice. Consider its selected evidence, whether facilitators criticised its absence or misuse, and how much it affects the customer's interests and decision. Item-level counts cover the whole feature and may not apply to a narrower signal.
- rationale: one sentence explaining the score. Do not claim exact numbers of facilitators or recordings for a split signal; those are calculated from the selected evidence in code.`
}

export function signalUserPrompt(category, items) {
  const lines = items.map((item) => {
    const records = (item.evidence_records || []).map((record) => ({ note_id: record.note_id, evidence: record.evidence, occurrence: record.observation?.occurrence, facilitator_view: record.observation?.facilitator_view }))
    return `${itemLine(item)} | evidence records: ${JSON.stringify(records)}`
  })
  return `Category: ${category.category}\nDescription: ${category.description}\n\nItems (key | behaviour | how facilitators noticed it | evidence records):\n${lines.join('\n')}`
}

export function signalSchema(itemKeys) {
  return {
    type: 'object',
    properties: {
      signals: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            signal: { type: 'string' },
            item_keys: { type: 'array', items: { type: 'string', enum: itemKeys } },
            evidence_note_ids: { type: 'array', items: { type: 'string' } },
            importance_score: { type: 'number', minimum: 1, maximum: 5 },
            rationale: { type: 'string' },
          },
          required: ['signal', 'item_keys', 'evidence_note_ids', 'importance_score', 'rationale'],
        },
      },
    },
    required: ['signals'],
  }
}
