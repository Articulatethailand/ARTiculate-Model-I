import { normalizeRubric } from './rubricScoring.js'

export const SIGNAL_RUBRIC_NAME = 'Communication signals'
export const SAMPLE_SIGNAL_RUBRIC_NAME = 'Communication signals (sample)'
const GENERATED_NAME = /^rubric_(?:sample_)?[0-9a-f]{8}_\d{4}-\d{2}-\d{2}$/

function normalizedSignalContent(catalogue) {
  if (!Array.isArray(catalogue?.categories)) throw new Error('The confirmed signal selection is unavailable.')
  const components = catalogue.categories.flatMap((category) => (category.signals || []).map((signal) => ({
    id: signal.signal_id,
    label: signal.signal,
    max: 1,
    category: category.category,
  })))
  const sample = /synthetic|fictional|\bfake\b|not research findings|local preview/i.test(String(catalogue.data_status || ''))
  const legacyName = sample ? SAMPLE_SIGNAL_RUBRIC_NAME : SIGNAL_RUBRIC_NAME
  if (!components.length || components.length > 200) throw new Error('Select between 1 and 200 signals for a Model 2 rubric.')
  return { sample, normalized: normalizeRubric({ name: legacyName, version: 'pending', components }) }
}

// Compare exactly what Model 2 receives, not the supporting notes or counts.
export function sameSignalRubricSelection(catalogue, selectedIds, sentCatalogue) {
  if (!Array.isArray(selectedIds) || !selectedIds.length || !Array.isArray(catalogue?.categories)) return false
  try {
    const selected = new Set(selectedIds)
    const current = { ...catalogue, categories: catalogue.categories.map(category => ({ ...category, signals: (category.signals || []).filter(signal => selected.has(signal.signal_id)) })) }
    return JSON.stringify(normalizedSignalContent(current).normalized) === JSON.stringify(normalizedSignalContent(sentCatalogue).normalized)
  } catch { return false }
}

// Only the chosen wording and category are shared with scorers; source notes,
// facilitator identities and model rationales remain in Signal Discovery.
export async function signalRubricFromSelection(catalogue, runId, { createdAt = catalogue?.selection?.selected_at } = {}) {
  if (!runId) throw new Error('The confirmed signal selection is unavailable.')
  const { sample, normalized } = normalizedSignalContent(catalogue)
  const legacyName = normalized.name
  const date = new Date(createdAt)
  if (!createdAt || Number.isNaN(date.getTime())) throw new Error('The run date is missing or invalid. The rubric cannot be named.')
  // Ignore the confirmation timestamp so retrying a request is idempotent.
  const bytes = new TextEncoder().encode(JSON.stringify({ runId, name: legacyName, components: normalized.components }))
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  const source = String(runId).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'run'
  return { ...normalized, name: `rubric_${sample ? 'sample_' : ''}${hash.slice(0, 8)}_${date.toISOString().slice(0, 10)}`, version: `m1-${source}-${hash.slice(0, 24)}` }
}

export function isSignalRubric(rubric) {
  return ([SIGNAL_RUBRIC_NAME, SAMPLE_SIGNAL_RUBRIC_NAME].includes(rubric?.name) || GENERATED_NAME.test(rubric?.name || '')) && String(rubric?.version || '').startsWith('m1-') && rubric?.components?.every((component) => component.max === 1)
}

export function rubricDisplayName(rubric) {
  return isSignalRubric(rubric) && GENERATED_NAME.test(rubric.name) ? rubric.name : `${rubric.name} · ${rubric.version}`
}

export function legacySignalNameForGenerated(rubric) {
  if (!isSignalRubric(rubric) || !GENERATED_NAME.test(rubric.name)) return null
  return rubric.name.startsWith('rubric_sample_') ? SAMPLE_SIGNAL_RUBRIC_NAME : SIGNAL_RUBRIC_NAME
}

// Keep every signal, including older rubrics with no category, in its original order.
export function groupSignalComponents(components) {
  const groups = new Map()
  for (const component of components) {
    const category = typeof component.category === 'string' ? component.category.trim() : ''
    if (!groups.has(category)) groups.set(category, { category, label: category || 'Other signals', components: [] })
    groups.get(category).components.push(component)
  }
  return [...groups.values()]
}

export function signalGroupScore(group, scores) {
  return { total: group.components.reduce((sum, component) => sum + (Number(scores?.[component.id]) === 1 ? 1 : 0), 0), max: group.components.length }
}
