// opens the files from a command line run folder (model1/output/<run>/) so the results
// can be looked at in the app: signal_catalogue.json is needed, the others add detail.
// second_opinion.jsonl holds the double-check, which the app uses to flag notes for review
import { attachReview, findReviewItems, summariseReview } from '../../model1/src/review.js'
import { newRunId } from './runStore.js'

async function readText(file) {
  return new TextDecoder().decode(await file.arrayBuffer())
}

function parseJsonLines(text) {
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line))
}

export async function importRunFiles(files) {
  const parsed = {}
  for (const file of files) {
    const text = await readText(file)
    try {
      if (file.name.endsWith('.jsonl') && file.name.includes('second_opinion')) parsed.checks = parseJsonLines(text)
      else if (file.name.endsWith('.jsonl')) parsed.tags = parseJsonLines(text)
      else {
        const data = JSON.parse(text)
        if (data.signal_catalogue?.output_type === 'communication_signal_catalogue' && Array.isArray(data.tags)) {
          // A 'Download everything' export contains both original and edited wording.
          // Restore edits separately, and never infer a live Model 2 publication from a file.
          parsed.export = data
          parsed.output = data.model_signal_catalogue || data.signal_catalogue
          parsed.tags = data.tags
          parsed.runLog = data.run_log
          parsed.evaluation = data.evaluation
        } else if (data.output_type === 'communication_signal_catalogue') parsed.output = data
        else if (data.run_id && data.models) parsed.runLog = data
        else if (data.items && data.totals) parsed.counts = data
        else if ('precision' in data && 'recall' in data) parsed.evaluation = data
      }
    } catch (error) {
      throw new Error(`Could not read ${file.name}: ${error.message}`)
    }
  }
  if (!parsed.output) throw new Error('Choose signal_catalogue.json from a run folder (tags.jsonl, run_log.json and evaluation.json are optional).')

  const provenance = parsed.output.provenance || {}
  // a resumed run can repeat a note in tags.jsonl, keep the latest line for each note
  const tags = Object.fromEntries((parsed.tags || []).map(tag => [tag.note_id, tag]))
  const checks = {}
  for (const check of parsed.checks || []) checks[check.note_id] = check
  const saved = parsed.export
  if (saved && !Array.isArray(parsed.output.categories)) throw new Error('Invalid exported signal catalogue.')
  if (saved && !parsed.output.review_summary?.second_opinion_used && Object.keys(tags).length === provenance.notes_analysed) {
    const features = new Map((saved.feature_catalogue?.features || []).map(feature => [feature.id, feature]))
    const items = findReviewItems(Object.values(tags), checks, features)
    parsed.output = attachReview(parsed.output, items, summariseReview(items, Object.keys(tags).length, false))
  }
  return {
    id: newRunId(),
    ...(saved ? {
      catalogue_snapshot: saved.feature_catalogue || null,
      signal_edits: saved.signal_edits || {},
      excluded_signal_ids: saved.excluded_signal_ids || [],
      reviewed_note_ids: saved.reviewed_note_ids || [],
      review_edits: saved.review_edits || {},
      review_changes: saved.review_changes || null,
    } : {}),
    source: 'imported',
    label: `${provenance.run_id || files[0].name} (opened from files)`,
    status: 'done',
    created_at: provenance.generated_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    config: { model: provenance.tagging_model, synthesisModel: provenance.synthesis_model, checkModel: provenance.check_model || undefined },
    note_ids: Object.keys(tags),
    tags,
    checks,
    output: parsed.output,
    totals: parsed.runLog?.totals || parsed.counts?.totals || saved?.totals || null,
    runLog: parsed.runLog || null,
    evaluation: parsed.evaluation || null,
  }
}
