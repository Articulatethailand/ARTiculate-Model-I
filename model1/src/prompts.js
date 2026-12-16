// prompts and json schemas for the three model steps: tag notes, group into categories, write signals

const CONTEXT = 'The recordings are adviser-customer role-plays used to train trusted financial and insurance advisers (ARTiculate Thailand).'

function featureLine(feature) {
  const example = feature.example ? ` e.g. "${feature.example}"` : ''
  const linkedGeneral = feature.linked_general_id ? ` General feature: ${feature.linked_general_id}.` : ''
  return `${feature.id} [${feature.category}] ${feature.name}: ${feature.behaviour}.${example}${linkedGeneral}`
}

// step 1: tag one facilitator note with catalogue features

export function taggingSystemPrompt(catalogue) {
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

export function signalSystemPrompt() {
  return `You help researchers build a communication rubric. ${CONTEXT}
You get one competency category and the behaviours facilitators noticed for it. Write the rubric signals for this category.

Rules:
- Each signal is one observable adviser behaviour written as one plain sentence in the third person, starting with a verb, for example "Asks the customer about their main goal before making a recommendation."
- Write the desired behaviour. For a problem behaviour, write what a good adviser does instead, for example "Accepts the customer's refusal without urging them to commit immediately."
- Use every item key exactly once. Merge items that describe the same behaviour into one signal. Keep different behaviours as separate signals.
- Linked general and industry features can describe the same behaviour at different levels. Consider merging them when appropriate, while retaining distinct behaviours. Do not add overlapping counts as if the same observation were independent evidence; one note can also describe different behaviours.
- importance_score: your rating from 1.0 to 5.0 (one decimal place) of how important the signal is for judging effective, trustworthy advice. Weigh how many facilitators noticed it on their own and in how many recordings, whether they criticised its absence or misuse, and how much it affects the customer's interests and decision.
- rationale: one sentence explaining the score using that evidence.`
}

export function signalUserPrompt(category, items) {
  const lines = items.map((item) => {
    const quotes = item.examples.map((example) => `"${example}"`).join('; ')
    return `${itemLine(item)}${quotes ? ` | example notes: ${quotes}` : ''}`
  })
  return `Category: ${category.category}\nDescription: ${category.description}\n\nItems (key | behaviour | how facilitators noticed it | example notes):\n${lines.join('\n')}`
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
            importance_score: { type: 'number', minimum: 1, maximum: 5 },
            rationale: { type: 'string' },
          },
          required: ['signal', 'item_keys', 'importance_score', 'rationale'],
        },
      },
    },
    required: ['signals'],
  }
}
