// keeps only the signals a researcher chose to send to model 2.
// ranks are renumbered within each category, but signal and category ids stay the same,
// so every signal model 2 receives can be traced back to the model 1 run it came from
export function selectSignals(catalogue, selectedIds, { selectedAt = new Date().toISOString() } = {}) {
  const chosen = new Set(selectedIds)
  const allSignals = catalogue.categories.flatMap((category) => category.signals)
  const categories = catalogue.categories
    .map((category) => ({
      ...category,
      signals: category.signals
        .filter((signal) => chosen.has(signal.signal_id))
        .map((signal, index) => ({ ...signal, rank: index + 1 })),
    }))
    .filter((category) => category.signals.length)

  return {
    ...catalogue,
    categories,
    selection: {
      selected_signals: categories.reduce((sum, category) => sum + category.signals.length, 0),
      total_signals: allSignals.length,
      excluded_signal_ids: allSignals.filter((signal) => !chosen.has(signal.signal_id)).map((signal) => signal.signal_id),
      selected_at: selectedAt,
    },
  }
}

// a run stores the signals that were left out, so new runs start with everything included
export function selectedIdsFor(catalogue, excludedIds = []) {
  const excluded = new Set(excludedIds)
  return catalogue.categories.flatMap((category) => category.signals).map((signal) => signal.signal_id).filter((id) => !excluded.has(id))
}

// A confirmation freezes the exact handoff, not just a list that can silently change later.
export function confirmSelection(catalogue, selectedIds, { confirmedAt = new Date().toISOString() } = {}) {
  const selected = selectSignals(catalogue, selectedIds, { selectedAt: confirmedAt })
  if (!selected.selection.selected_signals) throw new Error('Select at least one signal before confirming.')
  // Match the exported JSON and avoid sharing nested references with the live result.
  return { confirmed_at: confirmedAt, catalogue: JSON.parse(JSON.stringify(selected)) }
}

// Check whether the current source still matches the frozen handoff.
export function confirmedSelection(catalogue, selectedIds, confirmation) {
  if (!catalogue || !confirmation?.catalogue || !confirmation.confirmed_at || !selectedIds.length) return null
  const current = selectSignals(catalogue, selectedIds, { selectedAt: confirmation.confirmed_at })
  return JSON.stringify(current) === JSON.stringify(confirmation.catalogue) ? confirmation.catalogue : null
}

// A frozen handoff remains available even if the source run changes later.
export function lockedSelection(confirmation) {
  const catalogue = confirmation?.catalogue
  if (!confirmation?.confirmed_at || !Array.isArray(catalogue?.categories) || !catalogue.categories.every((category) => Array.isArray(category?.signals))) return null
  return catalogue.categories.some((category) => category.signals.length) ? catalogue : null
}
