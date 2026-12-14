// compares a run's tags with hand-written answers for the fake annotations.
// this is a sanity check for picking a model, not a research result

function ratio(top, bottom) {
  return bottom ? top / bottom : null
}

function percent(value) {
  return value === null ? 'n/a' : `${(value * 100).toFixed(0)}%`
}

// the gold file is model1/sample-data/fake_annotations.json, each note has a "gold" block
export function goldByNote(goldFile) {
  const gold = new Map()
  for (const session of goldFile.sessions) {
    for (const note of session.notes) gold.set(note.id, note.gold)
  }
  return gold
}

export function evaluateRun(results, gold) {
  let predicted = 0
  let predictedCorrect = 0
  let goldTotal = 0
  let goldFound = 0
  let verified = 0
  const irrelevant = { total: 0, correct: 0 }
  const newBehaviour = { expected: 0, found: 0, falseAlarms: 0 }
  const mistakes = []
  const timings = []

  for (const result of results) {
    const answer = gold.get(result.note_id)
    if (!answer) continue
    const expected = new Set(answer.features || [])
    const acceptable = new Set([...expected, ...(answer.also_acceptable || [])])
    const got = (result.features || []).map((tag) => tag.feature_id)

    predicted += got.length
    verified += (result.features || []).filter((tag) => tag.evidence_verified).length
    const wrong = got.filter((id) => !acceptable.has(id))
    predictedCorrect += got.length - wrong.length
    goldTotal += expected.size
    const missed = [...expected].filter((id) => !got.includes(id))
    goldFound += expected.size - missed.length

    if (answer.relevant === false) {
      irrelevant.total += 1
      if (!got.length && !result.new_behaviour) irrelevant.correct += 1
    }
    if (answer.new_behaviour) {
      newBehaviour.expected += 1
      if (result.new_behaviour) newBehaviour.found += 1
    } else if (result.new_behaviour) {
      newBehaviour.falseAlarms += 1
    }

    const seconds = (result.attempts || []).reduce((sum, attempt) => sum + attempt.duration_ms, 0) / 1000
    if (seconds) timings.push(seconds)
    if (wrong.length || missed.length || result.error) {
      mistakes.push({ note_id: result.note_id, text: result.text, wrong, missed, error: result.error || null })
    }
  }

  const precision = ratio(predictedCorrect, predicted)
  const recall = ratio(goldFound, goldTotal)
  return {
    notes: results.filter((result) => gold.has(result.note_id)).length,
    precision,
    recall,
    f1: precision !== null && recall !== null && precision + recall ? (2 * precision * recall) / (precision + recall) : null,
    evidence_verified: ratio(verified, predicted),
    irrelevant_notes_correct: ratio(irrelevant.correct, irrelevant.total),
    new_behaviour_found: ratio(newBehaviour.found, newBehaviour.expected),
    new_behaviour_false_alarms: newBehaviour.falseAlarms,
    failed_notes: results.filter((result) => result.error).length,
    seconds_per_note: timings.length ? timings.reduce((a, b) => a + b, 0) / timings.length : null,
    mistakes,
  }
}

export function formatEvaluation(report) {
  return [
    `Notes compared:        ${report.notes}`,
    `Precision:             ${percent(report.precision)}  (tags that were right or acceptable)`,
    `Recall:                ${percent(report.recall)}  (expected tags that were found)`,
    `F1:                    ${percent(report.f1)}`,
    `Evidence found in note: ${percent(report.evidence_verified)}`,
    `Off-topic notes left untagged: ${percent(report.irrelevant_notes_correct)}`,
    `New behaviours spotted: ${percent(report.new_behaviour_found)} (false alarms: ${report.new_behaviour_false_alarms})`,
    `Failed notes:          ${report.failed_notes}`,
    `Seconds per note:      ${report.seconds_per_note === null ? 'n/a' : report.seconds_per_note.toFixed(1)}`,
  ].join('\n')
}
