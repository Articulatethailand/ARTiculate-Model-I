// One Model 1 run, shared by the local background server and the browser runner
// used on hosted deployments. Neither caller needs to know how the other stores runs.
import { runModel1 } from './core.js'

// Marks the run as running and returns its first progress state.
export function beginRun(run, notes) {
  // Preserve any earlier second-pass data, but never run or use that pass on resume.
  if (run.config.checkModel) run.legacy_check_model = run.config.checkModel
  delete run.config.checkModel
  if (run.checks && Object.keys(run.checks).length) run.legacy_checks = run.checks
  delete run.checks
  run.tags ||= {}; run.status = 'running'; run.error = null
  run.updated_at = new Date().toISOString()
  return { runId: run.id, stage: 'tagging', message: 'Connecting to SOCLAAS...', done: Object.keys(run.tags).length, total: notes.length, lastTag: null }
}

// Runs (or resumes) the job, calling persist() after every change to job.run or job.progress.
export async function executeRun(job, client, { signal, persist }) {
  const { run, notes, catalogue } = job
  const notesById = new Map(notes.map((note) => [note.note_id, note]))
  const reuse = (saved) => new Map(Object.values(saved || {}).filter((tag) => !tag.error && notesById.has(tag.note_id)).map((tag) => [tag.note_id, { ...tag, text: notesById.get(tag.note_id).text }]))
  const done = reuse(run.tags)
  const save = () => { run.updated_at = new Date().toISOString(); persist() }
  const record = (field, tag, index, total) => {
    const { text, ...saved } = tag
    run[field][tag.note_id] = saved
    job.progress = { ...job.progress, done: index + 1, total, lastTag: saved }
    save()
  }
  try {
    const result = await runModel1(client, {
      catalogue, notes, model: run.config.model, synthesisModel: run.config.synthesisModel,
      runId: run.id, generatedBy: 'ARTiculate Signal Discovery (Model 1 in the app)',
      dataStatus: run.config.dataStatus, inputs: { catalogue: run.config.catalogue, annotations: run.config.annotations }, reviewedFrom: run.config.reviewedFrom || null, versionFrom: run.config.versionFrom || null,
      done, signal, onTagged: (tag, i, total) => record('tags', tag, i, total),
      progress: (message, stage) => {
        run.stage = stage
        job.progress = { ...job.progress, stage, message: message.trim() }
        save()
      },
    })
    Object.assign(run, { output: result.catalogue, review: result.reviewItems, runLog: result.runLog, totals: result.counted.totals, status: 'done' })
  } catch (error) {
    run.status = error.name === 'AbortError' ? 'stopped' : 'failed'
    run.error = error.name === 'AbortError' ? null : error.message
  } finally {
    job.progress = { ...job.progress, stage: run.status, message: run.error || '' }
    save()
  }
}
