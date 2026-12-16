import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runModel1 } from '../model1/src/core.js'
import { createDirectSoclaasClient, loadSoclaasConfig } from './soclaas.js'

const DEFAULT_DIR = join(process.cwd(), 'model1/output/signal-discovery-jobs')
const VALID_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/

export function createSignalJobs({ dir = DEFAULT_DIR, clientFactory = () => createDirectSoclaasClient(loadSoclaasConfig()) } = {}) {
  let active = null
  const path = (id) => {
    if (!VALID_ID.test(id || '')) throw new Error('Invalid run ID.')
    return join(dir, `${id}.json`)
  }
  function save(job) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path(job.run.id)
    const temp = `${file}.tmp`
    writeFileSync(temp, JSON.stringify(job), { mode: 0o600 })
    renameSync(temp, file)
  }
  function read(id) {
    try { return JSON.parse(readFileSync(path(id), 'utf8')) } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }
  function snapshot(job) {
    if (!job) return null
    // A server restart ends the in-memory worker; retain the checkpoint for explicit resume.
    if (job.run.status === 'running' && active?.id !== job.run.id) {
      job.run.status = 'interrupted'
      job.progress = { ...job.progress, stage: 'interrupted', message: 'The local server stopped. Resume to continue.' }
      save(job)
    }
    return { run: job.run, progress: job.progress }
  }
  function list() {
    let files
    try { files = readdirSync(dir).filter((name) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}\.json$/.test(name)) } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    return files.map((name) => snapshot(read(name.slice(0, -5)))).filter(Boolean)
      .sort((a, b) => String(b.run.created_at).localeCompare(String(a.run.created_at)))
  }
  async function execute(job, client, controller) {
    const { run, notes, catalogue } = job
    const notesById = new Map(notes.map((note) => [note.note_id, note]))
    const reuse = (saved) => new Map(Object.values(saved || {}).filter((tag) => !tag.error && notesById.has(tag.note_id)).map((tag) => [tag.note_id, { ...tag, text: notesById.get(tag.note_id).text }]))
    const done = reuse(run.tags)
    const persist = () => { run.updated_at = new Date().toISOString(); save(job) }
    const record = (field, tag, index, total) => {
      const { text, ...saved } = tag
      run[field][tag.note_id] = saved
      job.progress = { ...job.progress, done: index + 1, total, lastTag: saved }
      persist()
    }
    try {
      const result = await runModel1(client, {
        catalogue, notes, model: run.config.model, synthesisModel: run.config.synthesisModel,
        runId: run.id, generatedBy: 'ARTiculate Signal Discovery (Model 1 in the app)',
        dataStatus: run.config.dataStatus, inputs: { catalogue: run.config.catalogue, annotations: run.config.annotations }, reviewedFrom: run.config.reviewedFrom || null, versionFrom: run.config.versionFrom || null,
        done, signal: controller.signal, onTagged: (tag, i, total) => record('tags', tag, i, total),
        progress: (message, stage) => {
          run.stage = stage
          job.progress = { ...job.progress, stage, message: message.trim() }
          persist()
        },
      })
      Object.assign(run, { output: result.catalogue, review: result.reviewItems, runLog: result.runLog, totals: result.counted.totals, status: 'done' })
    } catch (error) {
      run.status = error.name === 'AbortError' ? 'stopped' : 'failed'
      run.error = error.name === 'AbortError' ? null : error.message
    } finally {
      job.progress = { ...job.progress, stage: run.status, message: run.error || '' }
      try { persist() } finally { if (active?.id === run.id) active = null }
    }
  }
  function start({ run, notes, catalogue }) {
    if (active) throw new Error('A run is already in progress.')
    if (!run || !VALID_ID.test(run.id || '')) throw new Error('Invalid run ID.')
    let job = read(run.id)
    if (job) {
      if (job.run.status === 'done') throw new Error('This run has already finished.')
      // Always resume the original inputs and checkpoint, not a stale browser copy.
      run = job.run; notes = job.notes; catalogue = job.catalogue
    } else {
      if (!run.config || !Array.isArray(notes) || !notes.length || !Array.isArray(catalogue?.features)) throw new Error('Invalid run inputs.')
      // Keep the original input so results and resumes survive a closed tab or changed app data.
      run.file_notes = notes
      job = { run, notes, catalogue }
    }
    const client = clientFactory()
    // Preserve any earlier second-pass data, but never run or use that pass on resume.
    if (run.config.checkModel) run.legacy_check_model = run.config.checkModel
    delete run.config.checkModel
    if (run.checks && Object.keys(run.checks).length) run.legacy_checks = run.checks
    delete run.checks
    run.tags ||= {}; run.status = 'running'; run.error = null
    run.updated_at = new Date().toISOString()
    job.progress = { runId: run.id, stage: 'tagging', message: 'Connecting to SOCLAAS...', done: Object.keys(run.tags).length, total: notes.length, lastTag: null }
    const controller = new AbortController()
    active = { id: run.id, controller }
    try { save(job) } catch (error) { active = null; throw error }
    // No browser connection is needed once the job has been accepted.
    void execute(job, client, controller).catch((error) => { console.error('Signal Discovery could not save a background run:', error.message) })
    return snapshot(job)
  }
  function stop(id) {
    if (!active || active.id !== id) throw new Error('This run is not running.')
    active.controller.abort()
  }
  function remove(id) {
    if (active?.id === id) throw new Error('Stop the run before deleting it.')
    rmSync(path(id), { force: true })
  }
  return { start, list, get: (id) => snapshot(read(id)), stop, remove }
}

export const signalJobs = createSignalJobs()

export function signalJobsMiddleware(req, res) {
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)) }
  const match = req.url.match(/^\/api\/signal-discovery\/jobs(?:\/([a-zA-Z0-9_-]+))?(?:\/(stop))?$/)
  if (!match) return send(404, { error: 'Not found.' })
  const [, id, action] = match
  try {
    if (req.method === 'GET' && !id) return send(200, { jobs: signalJobs.list() })
    if (req.method === 'GET' && id && !action) {
      const job = signalJobs.get(id)
      return send(job ? 200 : 404, job || { error: 'Run not found.' })
    }
    if (req.headers.origin !== `http://${req.headers.host}` || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(403, { error: 'Invalid request.' })
    if (req.method === 'POST' && id && action === 'stop') { signalJobs.stop(id); return send(200, { ok: true }) }
    if (req.method === 'DELETE' && id && !action) { signalJobs.remove(id); return send(200, { ok: true }) }
    if (req.method !== 'POST' || id) return send(405, { error: 'Method not allowed.' })
    let body = ''; let tooLarge = false
    req.on('data', (chunk) => { body += chunk; if (body.length > 10_000_000) { tooLarge = true; req.destroy() } })
    req.on('end', () => {
      if (tooLarge) return
      try { send(202, signalJobs.start(JSON.parse(body))) } catch (error) { send(400, { error: error instanceof SyntaxError ? 'Invalid request.' : error.message }) }
    })
  } catch (error) { send(400, { error: error.message }) }
}
