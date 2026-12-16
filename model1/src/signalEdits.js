export const SIGNAL_TEXT_MAX = 500

export function makeSignalEdit(original, text, editedAt = new Date().toISOString()) {
  const wording = String(text ?? '').trim()
  if (!wording) throw new Error('Enter a signal before saving.')
  if (wording === original) return null
  if (wording.length > SIGNAL_TEXT_MAX) throw new Error(`Keep the signal within ${SIGNAL_TEXT_MAX} characters.`)
  return { original_signal: original, edited_signal: wording, edited_at: editedAt }
}

// Only apply an edit to the exact original it was written for.
export function applySignalEdits(catalogue, edits = {}) {
  if (!catalogue?.categories) return { catalogue, staleIds: [] }
  const remaining = new Set(Object.keys(edits || {}))
  const staleIds = []
  const categories = catalogue.categories.map((category) => ({
    ...category,
    signals: category.signals.map((signal) => {
      const edit = edits?.[signal.signal_id]
      if (!edit) return signal
      remaining.delete(signal.signal_id)
      if (edit.original_signal !== signal.signal || typeof edit.edited_signal !== 'string' || !edit.edited_signal.trim() || edit.edited_signal.length > SIGNAL_TEXT_MAX || typeof edit.edited_at !== 'string' || !edit.edited_at) {
        staleIds.push(signal.signal_id)
        return signal
      }
      return { ...signal, signal: edit.edited_signal, manual_edit: { original_signal: edit.original_signal, edited_at: edit.edited_at, ...(signal.manual_edit ? { previous_edit: signal.manual_edit } : {}) } }
    }),
  }))
  return { catalogue: { ...catalogue, categories }, staleIds: [...staleIds, ...remaining] }
}
