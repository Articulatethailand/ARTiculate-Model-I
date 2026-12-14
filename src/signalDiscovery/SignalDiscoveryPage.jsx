import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { createOllamaClient } from '../../model1/src/ollama.js'
import { notesFromExportBook, notesFromJson, notesFromSample, notesFromSessions, prepareNotes } from '../../model1/src/notes.js'
import { evaluateRun, goldByNote } from '../../model1/src/evaluate.js'
import sampleAnnotations from '../../model1/sample-data/fake_annotations.json'
import { DEFAULT_DATA_STATUS, MEASURED, MODELS } from '../../model1/src/defaults.js'
import { selectSignals, selectedIdsFor } from '../../model1/src/selection.js'
import { findReviewItems } from '../../model1/src/review.js'
import { formatTime } from '../lib/annotationData'
import { loadAppSessions } from './appData.js'
import { builtInCatalogue, catalogueFromFile, forgetCatalogue, readSavedCatalogue, saveCatalogue, sha256Hex } from './catalogueSource.js'
// the feature list ships with the app, read as text so its hash matches the file
import builtInCatalogueText from '../../model1/catalogue/feature_catalogue.json?raw'
import { deleteRun, listRuns, newRunId, readRun, saveRun } from './runStore.js'
import { activeRunId, startRun, stopRun, subscribe } from './runner.js'
import { importRunFiles } from './importRun.js'
import './signalDiscovery.css'

// fake facilitator notes for trying things out, with expected answers to score sample runs against
const SAMPLE_NOTES = notesFromSample(sampleAnnotations)
const SAMPLE_LABELS = new Map(sampleAnnotations.facilitators.map((f) => [f.id, f.label]))
const SAMPLE_GOLD = goldByNote(sampleAnnotations)
const SAMPLE_RECORDINGS = [...new Set(SAMPLE_NOTES.map((note) => note.recording_id))].sort()

const HOST_KEY = 'signal-discovery-ollama-host'
const DEFAULT_HOST = 'http://localhost:11434'

function minutes(value) {
  if (value < 1) return 'under a minute'
  if (value < 90) return `about ${Math.round(value)} min`
  return `about ${(value / 60).toFixed(1)} hours`
}

function shortId(id) {
  const text = String(id || '')
  return text.length > 12 ? `...${text.slice(-6)}` : text
}

function download(filename, data) {
  const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// marks the quoted evidence inside a note so the reader sees exactly what the model relied on
function Highlighted({ text, quotes }) {
  const lower = text.toLowerCase()
  const ranges = []
  for (const quote of quotes) {
    const at = quote ? lower.indexOf(quote.toLowerCase()) : -1
    if (at >= 0) ranges.push([at, at + quote.length])
  }
  ranges.sort((a, b) => a[0] - b[0])
  const parts = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start < cursor) continue
    if (start > cursor) parts.push(text.slice(cursor, start))
    parts.push(<mark key={start}>{text.slice(start, end)}</mark>)
    cursor = end
  }
  parts.push(text.slice(cursor))
  return <>{parts}</>
}

function StatusBadge({ status }) {
  const labels = { done: 'Finished', running: 'Running', stopped: 'Stopped', failed: 'Failed', interrupted: 'Interrupted', imported: 'Opened from files' }
  return <span className={`sd-status sd-status-${status}`}>{labels[status] || status}</span>
}

// 1. is ollama running on this computer and are the two models installed
function ComputerCheck({ host, setHost, ollama, onCheck }) {
  const origin = window.location.origin
  const isLocalPage = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  const missing = [MODELS.tagging, MODELS.catalogue].filter((model) => !ollama.models.some((name) => name === model || name === `${model}:latest`))
  const ready = ollama.status === 'ready' && !missing.length
  return <section className="sd-card">
    <div className="sd-card-head">
      <div><div className="section-kicker">STEP 1</div><h2>Check this computer</h2></div>
      <span className={`sd-light ${ready ? 'sd-light-ok' : ollama.status === 'checking' ? 'sd-light-wait' : 'sd-light-bad'}`}>{ready ? 'Ready' : ollama.status === 'checking' ? 'Checking...' : 'Not ready'}</span>
    </div>
    <p className="sd-help">Signal Discovery runs the AI on this computer with Ollama, so facilitator notes never leave it.</p>
    <div className="sd-checklist">
      <div className={ollama.status === 'ready' ? 'sd-check-ok' : 'sd-check-bad'}>
        <strong>Ollama</strong>
        <span>{ollama.status === 'ready' ? `Running (version ${ollama.version})` : ollama.status === 'checking' ? 'Checking...' : `Not reachable at ${host}`}</span>
      </div>
      {[['Reads the notes', MODELS.tagging], ['Writes the signal list', MODELS.catalogue]].map(([role, model]) => (
        <div key={model} className={ollama.status === 'ready' && !missing.includes(model) ? 'sd-check-ok' : 'sd-check-bad'}>
          <strong>{model}</strong>
          <span>{role}. {ollama.status !== 'ready' ? '' : missing.includes(model) ? <>Not installed. In PowerShell run <code>ollama pull {model}</code></> : 'Installed.'}</span>
        </div>
      ))}
    </div>
    {ollama.status === 'error' && <div className="sd-fix">
      <strong>How to fix</strong>
      <ol>
        <li>Start the Ollama app on this computer (Start menu, then Ollama).</li>
        {!isLocalPage && <li>Allow this site to use Ollama: in PowerShell run <code>setx OLLAMA_ORIGINS "{origin}"</code>, then quit and restart Ollama.</li>}
        <li>If the browser asks to let this site reach devices on your local network, choose Allow.</li>
      </ol>
      <span className="sd-muted">{ollama.error}</span>
    </div>}
    <div className="sd-inline">
      <label className="sd-host">Ollama address<input value={host} onChange={(event) => setHost(event.target.value)} spellCheck="false" /></label>
      <button className="button button-secondary" type="button" onClick={onCheck}>Check again</button>
    </div>
  </section>
}

// 2. which notes and which feature list
function InputsCard({ previewMode, sessionsState, source, setSource, fileNotes, onNotesFile, includeDrafts, setIncludeDrafts, recordingCodes, selectedCodes, toggleCode, prepared, catalogue, onCatalogueFile, onForgetCatalogue, inputError }) {
  const notesInput = useRef(null)
  const catalogueInput = useRef(null)
  return <section className="sd-card">
    <div className="sd-card-head"><div><div className="section-kicker">STEP 2</div><h2>Choose the notes and the feature list</h2></div></div>

    <h3 className="sd-subhead">Facilitator notes</h3>
    <div className="sd-choice">
      <label className={source === 'app' ? 'sd-option active' : 'sd-option'}>
        <input type="radio" name="sd-source" checked={source === 'app'} onChange={() => setSource('app')} />
        <span><strong>Saved in the app</strong><em>{previewMode ? 'Notes saved in this browser\'s local preview.' : 'Every session facilitators saved, the same as the Review page.'}</em></span>
      </label>
      <label className={source === 'sample' ? 'sd-option active' : 'sd-option'}>
        <input type="radio" name="sd-source" checked={source === 'sample'} onChange={() => setSource('sample')} />
        <span><strong>Sample notes (fake)</strong><em>{SAMPLE_NOTES.length} invented notes from 3 fake facilitators on 4 fake recordings, for trying things out. Runs are scored against the expected answers.</em></span>
      </label>
      <label className={source === 'file' ? 'sd-option active' : 'sd-option'}>
        <input type="radio" name="sd-source" checked={source === 'file'} onChange={() => setSource('file')} />
        <span><strong>From a file</strong><em>An Excel export from the Review page, or a notes JSON file.</em></span>
      </label>
    </div>

    {source === 'app' && <div className="sd-source-body">
      {sessionsState.loading ? <p className="sd-muted">Loading saved sessions...</p>
        : sessionsState.error ? <div className="upload-error">{sessionsState.error}</div>
          : !recordingCodes.length ? <p className="sd-muted">No saved sessions with notes yet. Facilitators need to save notes first.</p>
            : <>
              <span className="sd-label">Recordings (none selected means all)</span>
              <div className="sd-chips">{recordingCodes.map((code) => <button key={code} type="button" className={selectedCodes.has(code) ? 'sd-chip active' : 'sd-chip'} onClick={() => toggleCode(code)}>{code}</button>)}</div>
            </>}
    </div>}

    {source === 'sample' && <div className="sd-source-body">
      <span className="sd-label">Recordings (none selected means all, pick one for a quick run)</span>
      <div className="sd-chips">{recordingCodes.map((code) => <button key={code} type="button" className={selectedCodes.has(code) ? 'sd-chip active' : 'sd-chip'} onClick={() => toggleCode(code)}>{code}</button>)}</div>
    </div>}

    {source === 'file' && <div className="sd-source-body">
      <input ref={notesInput} className="visually-hidden" type="file" accept=".xlsx,.json" onChange={onNotesFile} />
      <button className="button button-secondary" type="button" onClick={() => notesInput.current?.click()}>{fileNotes ? 'Choose another file' : 'Choose file'}</button>
      {fileNotes && <span className="sd-file-name">{fileNotes.label}</span>}
    </div>}

    <label className="sd-toggle"><input type="checkbox" checked={includeDrafts} onChange={(event) => setIncludeDrafts(event.target.checked)} /> Include draft sessions</label>
    <div className="sd-summary-line">
      {prepared
        ? <><strong>{prepared.notes.length}</strong> notes from <strong>{new Set(prepared.notes.map((n) => n.facilitator_id)).size}</strong> facilitator(s) across <strong>{new Set(prepared.notes.map((n) => n.recording_id)).size}</strong> recording(s){prepared.skipped.drafts ? `, ${prepared.skipped.drafts} draft note(s) left out` : ''}</>
        : <span className="sd-muted">No notes chosen yet.</span>}
    </div>

    <h3 className="sd-subhead">Feature list</h3>
    <div className="sd-source-body">
      {catalogue
        ? <div className="sd-catalogue"><strong>{catalogue.label}</strong><span>{catalogue.features.length} features{catalogue.source === 'file' ? `, loaded ${new Date(catalogue.loaded_at).toLocaleDateString()}` : ''}</span>{catalogue.source === 'file' && <button className="text-button" type="button" onClick={onForgetCatalogue}>Use the built-in list</button>}</div>
        : <p className="sd-muted">Loading the feature list...</p>}
      <input ref={catalogueInput} className="visually-hidden" type="file" accept=".xlsx,.json" onChange={onCatalogueFile} />
      <button className="button button-secondary" type="button" onClick={() => catalogueInput.current?.click()}>{catalogue ? 'Load a newer version' : 'Load feature list'}</button>
      <p className="sd-help">If the workbook has changed, load the new workbook (.xlsx) or a re-extracted feature_catalogue.json.</p>
    </div>
    {inputError && <div className="upload-error" role="alert">{inputError}</div>}
  </section>
}

// 3. run, with progress while it works
function RunCard({ canRun, blockers, prepared, live, running, onRun, onStop, doubleCheck, setDoubleCheck }) {
  const perNote = MEASURED.secondsPerNote + (doubleCheck ? MEASURED.checkSecondsPerNote : 0)
  const estimate = prepared ? (prepared.notes.length * perNote) / 60 + MEASURED.catalogueMinutes : 0
  const percent = live.total ? Math.round((live.done / live.total) * 100) : 0
  const counting = live.stage === 'tagging' || live.stage === 'checking'
  const stageLabels = { tagging: 'Reading notes', checking: 'Double-checking notes', counting: 'Counting', grouping: 'Grouping into categories', writing: 'Writing signals' }
  return <section className="sd-card">
    <div className="sd-card-head"><div><div className="section-kicker">STEP 3</div><h2>Run</h2></div></div>
    {running
      ? <div className="sd-progress">
        <div className="sd-progress-top"><strong>{stageLabels[live.stage] || 'Working'}</strong><span>{counting ? `${live.done} of ${live.total} notes` : live.message}</span></div>
        <div className="sd-bar"><span style={{ width: `${counting ? percent : 100}%` }} className={counting ? '' : 'sd-bar-pulse'} /></div>
        {live.lastTag && <p className="sd-muted">Last note: {live.lastTag.recording_id} at {formatTime(live.lastTag.timestamp_seconds)} {'->'} {live.lastTag.features?.map((f) => f.feature_id).join(', ') || (live.lastTag.relevant === false ? 'off-topic' : 'nothing found')}</p>}
        <p className="sd-help">Keep this tab open. You can switch to Review and come back. If the tab closes, open the run below and press Resume.</p>
        <button className="button button-secondary" type="button" onClick={onStop}>Stop</button>
      </div>
      : <>
        <label className="sd-toggle sd-toggle-block"><input type="checkbox" checked={doubleCheck} onChange={(event) => setDoubleCheck(event.target.checked)} /> <span><strong>Double-check every note</strong> with a second model and flag disagreements for review (recommended, about {MEASURED.checkSecondsPerNote} s more per note)</span></label>
        <p className="sd-help">{prepared ? `${prepared.notes.length} notes will take ${minutes(estimate)} on a laptop like the team's.` : 'Choose the notes and the feature list first.'}</p>
        {blockers.length > 0 && <ul className="sd-blockers">{blockers.map((text) => <li key={text}>{text}</li>)}</ul>}
        <button className="button button-primary" type="button" disabled={!canRun} onClick={onRun}>Find signals <span>↗</span></button>
      </>}
  </section>
}

// the review reasons that matter to one signal: those about its notes, and about its features where a reason names one
function signalReasons(signal, reviewByNote) {
  const found = new Map()
  for (const noteId of signal.evidence_note_ids || []) {
    const item = reviewByNote.get(noteId)
    if (!item) continue
    const reasons = item.reasons.filter((reason) => !reason.feature_id || (signal.source_feature_ids || []).includes(reason.feature_id))
    if (reasons.length) found.set(noteId, reasons)
  }
  return found
}

function SignalRow({ signal, run, notesById, facilitatorLabels, catalogueById, selected, onToggle, reviewByNote, reviewed }) {
  const doubts = signalReasons(signal, reviewByNote)
  const open = [...doubts.keys()].filter((id) => !reviewed.has(id)).length
  const tags = Object.values(run.tags || {})
  const quotesByNote = {}
  for (const tag of tags) {
    for (const found of tag.features || []) {
      if (signal.source_feature_ids?.includes(found.feature_id)) {
        if (!quotesByNote[tag.note_id]) quotesByNote[tag.note_id] = []
        quotesByNote[tag.note_id].push(found.evidence)
      }
    }
  }
  // the tick box sits outside the details so ticking it does not open the signal
  return <div className={selected ? 'sd-signal-row' : 'sd-signal-row sd-off'}>
    <input className="sd-pick" type="checkbox" checked={selected} onChange={onToggle} aria-label={`Send to Model 2: ${signal.signal}`} title="Send to Model 2" />
    <details className="sd-signal">
    <summary>
      <span className="sd-rank">{signal.rank}</span>
      <span className="sd-signal-text">{signal.signal}{signal.is_new_candidate && <span className="sd-new">New</span>}{doubts.size > 0 && <span className={open ? 'sd-flag' : 'sd-flag sd-flag-done'} title="Notes behind this signal that were flagged for review">{open ? `${open} to review` : 'Reviewed'}</span>}</span>
      <span className="sd-score" title="Importance from 1 to 5, set by the model"><span className="sd-score-bar"><span style={{ width: `${(signal.importance_score / 5) * 100}%` }} /></span>{signal.importance_score}</span>
      <span className="sd-counts">{signal.facilitator_count ?? '?'} facilitator{signal.facilitator_count === 1 ? '' : 's'} · {signal.recording_count ?? '?'} recording{signal.recording_count === 1 ? '' : 's'}</span>
    </summary>
    <div className="sd-signal-body">
      {signal.importance_rationale && <p><span className="sd-label">Why this score</span>{signal.importance_rationale}</p>}
      {!!signal.source_feature_ids?.length && <div className="sd-sources"><span className="sd-label">From workbook features</span>{signal.source_feature_ids.map((id) => <span key={id} className="sd-feature">{id}{catalogueById.get(id) ? ` ${catalogueById.get(id).name}` : ''}</span>)}</div>}
      {!!signal.new_behaviours?.length && <div className="sd-sources"><span className="sd-label">Not in the workbook</span>{signal.new_behaviours.map((text) => <span key={text} className="sd-feature">{text}</span>)}</div>}
      <span className="sd-label">Notes behind this signal</span>
      <div className="sd-evidence">
        {(signal.evidence_note_ids || []).map((id) => {
          const note = notesById.get(id)
          return <div key={id} className="sd-note">
            {note
              ? <><div className="sd-note-meta"><strong>{note.recording_id}</strong><span>{formatTime(note.timestamp_seconds)}</span><span>{facilitatorLabels.get(note.facilitator_id) || `Facilitator ${shortId(note.facilitator_id)}`}</span></div><p><Highlighted text={note.text} quotes={quotesByNote[id] || []} /></p>{doubts.has(id) && <ul className="sd-doubts">{doubts.get(id).map((reason) => <li key={reason.text}>{reason.text}</li>)}</ul>}</>
              : <p className="sd-muted">Note {shortId(id)} is not available here (it may have been deleted or came from another dataset).</p>}
          </div>
        })}
      </div>
    </div>
    </details>
  </div>
}

// ticks every signal in a category, shows a dash when only some are ticked
function CategoryPick({ ids, selected, onChange, label }) {
  const box = useRef(null)
  const count = ids.filter((id) => selected.has(id)).length
  useEffect(() => { if (box.current) box.current.indeterminate = count > 0 && count < ids.length }, [count, ids.length])
  return <input ref={box} className="sd-pick" type="checkbox" checked={count === ids.length} onChange={() => onChange(ids, count < ids.length)} aria-label={`Send all of ${label} to Model 2`} title="Send this whole category to Model 2" />
}

const REASON_LABELS = { second_opinion: 'Second check disagrees', doubt: 'Model unsure', quote: 'Quote not in note', new: 'Not in the Excel', failed: 'Could not read' }

// notes flagged for a person to check, with a tick to mark each one reviewed
function ReviewPanel({ items, run, notesById, facilitatorLabels, catalogueById, reviewed, onReviewedChange }) {
  const [showDone, setShowDone] = useState(false)
  const left = items.filter((item) => !reviewed.has(item.note_id))
  const shown = showDone ? items : left
  const toggle = (id) => {
    const next = new Set(reviewed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onReviewedChange([...next])
  }
  const secondOpinionUsed = Boolean(run.config?.checkModel || run.output?.provenance?.check_model || Object.keys(run.checks || {}).length)
  return <details className="sd-review" open={left.length > 0}>
    <summary>
      <span className="sd-review-title">Needs review</span>
      <span className="sd-muted">{left.length} of {items.length} flagged note{items.length === 1 ? '' : 's'} still to check{secondOpinionUsed ? '' : '. This run had no second check, so only the model\'s own doubts and code checks are flagged.'}</span>
    </summary>
    <div className="sd-review-body">
      <div className="sd-review-tools"><label className="sd-toggle"><input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> Show notes already reviewed</label></div>
      {!shown.length && <p className="sd-muted">{items.length ? 'Every flagged note has been reviewed.' : 'Nothing was flagged.'}</p>}
      {shown.map((item) => {
        const note = notesById.get(item.note_id)
        const tag = run.tags?.[item.note_id]
        return <div key={item.note_id} className={reviewed.has(item.note_id) ? 'sd-review-item sd-review-done' : 'sd-review-item'}>
          <div className="sd-note-meta"><strong>{item.recording_id || note?.recording_id}</strong><span>{formatTime(item.timestamp_seconds ?? note?.timestamp_seconds ?? 0)}</span><span>{facilitatorLabels.get(item.facilitator_id) || `Facilitator ${shortId(item.facilitator_id)}`}</span></div>
          <p className="sd-review-note">{note ? <Highlighted text={note.text} quotes={(tag?.features || []).map((f) => f.evidence)} /> : <span className="sd-muted">Note {shortId(item.note_id)} is not available here.</span>}</p>
          <div className="sd-sources"><span className="sd-label">Model tagged</span>{item.feature_ids.length ? item.feature_ids.map((id) => <span key={id} className="sd-feature">{id}{catalogueById.get(id) ? ` ${catalogueById.get(id).name}` : ''}</span>) : <span className="sd-muted">nothing</span>}</div>
          <ul className="sd-doubts">{item.reasons.map((reason) => <li key={reason.text}><span className="sd-reason-kind">{REASON_LABELS[reason.kind] || reason.kind}</span>{reason.text}</li>)}</ul>
          <label className="sd-toggle"><input type="checkbox" checked={reviewed.has(item.note_id)} onChange={() => toggle(item.note_id)} /> Reviewed</label>
        </div>
      })}
    </div>
  </details>
}

function Results({ run, interrupted, notesById, facilitatorLabels, catalogueById, onResume, onDelete, canResume, onSelectionChange, onReviewedChange, onModel2 }) {
  const output = run.output
  // app runs keep the flags worked out during the run, opened or older runs work them out from their tags
  const reviewItems = output ? (run.review || findReviewItems(Object.values(run.tags || {}), run.checks || {}, catalogueById)) : []
  const reviewByNote = new Map(reviewItems.map((item) => [item.note_id, item]))
  const evaluation = run.evaluation || (output && run.source === 'sample' ? evaluateRun(Object.values(run.tags || {}), SAMPLE_GOLD) : null)
  const reviewed = new Set(run.reviewed_note_ids || [])
  const selectedIds = output ? selectedIdsFor(output, run.excluded_signal_ids) : []
  const selected = new Set(selectedIds)
  const allIds = output ? selectedIdsFor(output) : []
  // the run stores what was left out, so this turns a set of ticked ids back into that list
  const setSelected = (next) => onSelectionChange(allIds.filter((id) => !next.has(id)))
  const toggle = (id) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }
  const setMany = (ids, include) => {
    const next = new Set(selected)
    ids.forEach((id) => (include ? next.add(id) : next.delete(id)))
    setSelected(next)
  }
  const forModel2 = () => selectSignals(output, selectedIds)
  const totals = run.totals || {}
  const provenance = output?.provenance || {}
  const signals = output ? output.categories.reduce((sum, category) => sum + category.signals.length, 0) : 0
  const status = interrupted ? 'interrupted' : run.source === 'imported' ? 'imported' : run.status
  return <section className="sd-results">
    <div className="sd-results-head">
      <div>
        <div className="section-kicker">RESULTS</div>
        <h2>{run.label}</h2>
        <div className="sd-run-meta"><StatusBadge status={status} /><span>{new Date(run.created_at).toLocaleString()}</span>{provenance.tagging_model && <span>{provenance.tagging_model} + {provenance.synthesis_model}</span>}</div>
      </div>
      <div className="dashboard-actions">
        {(status === 'stopped' || status === 'failed' || status === 'interrupted') && <button className="button button-primary" type="button" disabled={!canResume} onClick={onResume}>Resume</button>}
        {output && <button className="button button-primary" type="button" disabled={!selectedIds.length} onClick={() => download(`signal_catalogue_${run.id}${selectedIds.length < allIds.length ? `_${selectedIds.length}-signals` : ''}.json`, forModel2())}>Download for Model 2 ({selectedIds.length}) <span>↓</span></button>}
        {output && onModel2 && <button className="button button-secondary" type="button" disabled={!selectedIds.length} onClick={() => onModel2({selected: forModel2(), full: output})}>Open in Model 2</button>}
        {output && <button className="button button-secondary" type="button" onClick={() => download(`signal_discovery_run_${run.id}.json`, { signal_catalogue: output, for_model_2: forModel2(), tags: Object.values(run.tags || {}), totals: run.totals || null, run_log: run.runLog || null, evaluation: run.evaluation || null })}>Download everything</button>}
        <button className="button button-secondary" type="button" onClick={onDelete}>Delete</button>
      </div>
    </div>

    {run.error && <div className="upload-error" role="alert">{run.error}</div>}
    {!output && !run.error && <p className="sd-muted">{status === 'running' ? 'Results appear here when the run finishes.' : `${Object.keys(run.tags || {}).length} of ${run.note_ids?.length || 0} notes were read before this run stopped.`}</p>}

    {output && <>
      <div className="sd-tiles">
        {[
          ['Notes read', provenance.notes_analysed],
          ['Facilitators', provenance.facilitators],
          ['Recordings', provenance.recordings],
          ['Categories', output.categories.length],
          ['Signals', signals],
          ['Notes to review', reviewItems.filter((item) => !reviewed.has(item.note_id)).length],
        ].map(([label, value]) => <div key={label} className="sd-tile"><strong>{value ?? '?'}</strong><span>{label}</span></div>)}
      </div>
      <div className="sd-info"><span className="sd-info-icon">i</span><span>{output.data_status} Scores are the model's judgement and need facilitator review{totals.unverified_tags ? `. ${totals.unverified_tags} tag(s) were left out because the quoted words were not in the note` : ''}{totals.irrelevant_notes ? `. ${totals.irrelevant_notes} note(s) were off-topic` : ''}.</span></div>
      {evaluation && <div className="sd-eval">Against the fake answers: precision {Math.round(evaluation.precision * 100)}%, recall {Math.round(evaluation.recall * 100)}%, F1 {Math.round(evaluation.f1 * 100)}% over {evaluation.notes} notes.</div>}
      <ReviewPanel items={reviewItems} run={run} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} reviewed={reviewed} onReviewedChange={onReviewedChange} />
      <div className="sd-pickbar">
        <span><strong>{selectedIds.length}</strong> of {allIds.length} signals will go to Model 2. Tick the ones to keep.</span>
        <span className="sd-pickbar-actions">
          <button className="text-button" type="button" onClick={() => setSelected(new Set(allIds))}>Select all</button>
          <button className="text-button" type="button" onClick={() => setSelected(new Set())}>Clear all</button>
        </span>
      </div>
      {output.categories.map((category) => {
        const ids = category.signals.map((signal) => signal.signal_id)
        const kept = ids.filter((id) => selected.has(id)).length
        return <div key={category.category_id} className="sd-category">
          <div className="sd-category-head"><CategoryPick ids={ids} selected={selected} onChange={setMany} label={category.category} /><span className="sd-cat-id">{category.category_id}</span><h3>{category.category}</h3><span className="sd-muted">{kept} of {ids.length} signal{ids.length === 1 ? '' : 's'} selected</span></div>
          {category.signals.map((signal) => <SignalRow key={signal.signal_id} signal={signal} run={run} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} selected={selected.has(signal.signal_id)} onToggle={() => toggle(signal.signal_id)} reviewByNote={reviewByNote} reviewed={reviewed} />)}
        </div>
      })}
    </>}
  </section>
}

export default function SignalDiscoveryPage({ previewMode = false, onModel2 }) {
  const [host, setHostState] = useState(() => window.localStorage.getItem(HOST_KEY) || DEFAULT_HOST)
  const [ollama, setOllama] = useState({ status: 'checking', version: '', models: [], error: '' })
  const [sessionsState, setSessionsState] = useState({ loading: true, error: '', sessions: [] })
  const [source, setSource] = useState('app')
  const [fileNotes, setFileNotes] = useState(null)
  const [includeDrafts, setIncludeDrafts] = useState(false)
  const [doubleCheck, setDoubleCheck] = useState(true)
  const [selectedCodes, setSelectedCodes] = useState(() => new Set())
  const [catalogue, setCatalogue] = useState(() => readSavedCatalogue())

  // use the list built into the app, unless the researcher loaded a newer file themselves
  useEffect(() => {
    if (catalogue?.source === 'file') return
    let active = true
    builtInCatalogue(builtInCatalogueText)
      .then((loaded) => {
        if (!active) return
        saveCatalogue(loaded)
        setCatalogue(loaded)
      })
      .catch(() => {})
    return () => { active = false }
  }, [catalogue?.source])
  const [inputError, setInputError] = useState('')
  const [runs, setRuns] = useState(() => listRuns())
  const [selectedRunId, setSelectedRunId] = useState(() => listRuns()[0]?.id || null)
  const [live, setLive] = useState({ stage: 'idle', done: 0, total: 0 })
  const [runVersion, setRunVersion] = useState(0)
  const openInput = useRef(null)

  const setHost = (value) => { setHostState(value); window.localStorage.setItem(HOST_KEY, value) }

  const checkOllama = useCallback(async () => {
    setOllama((current) => ({ ...current, status: 'checking', error: '' }))
    try {
      const client = createOllamaClient({ host, timeoutMs: 6000 })
      const version = (await client.version()).version
      const installed = await client.tags()
      setOllama({ status: 'ready', version, models: (installed.models || []).map((model) => model.name), error: '' })
    } catch (error) {
      setOllama({ status: 'error', version: '', models: [], error: error.message })
    }
  }, [host])

  useEffect(() => { checkOllama() }, [checkOllama])

  useEffect(() => {
    let active = true
    loadAppSessions({ previewMode })
      .then((sessions) => active && setSessionsState({ loading: false, error: '', sessions }))
      .catch((error) => active && setSessionsState({ loading: false, error: error.message, sessions: [] }))
    return () => { active = false }
  }, [previewMode])

  // follow the runner, and refresh the saved runs whenever it reports progress
  useEffect(() => subscribe((state) => { setLive(state); setRuns(listRuns()); setRunVersion((n) => n + 1) }), [])

  const sessions = sessionsState.sessions
  const recordingCodes = useMemo(() => (source === 'sample' ? SAMPLE_RECORDINGS : [...new Set(sessions.filter((s) => s.notes.length).map((s) => s.recordingCode))].sort()), [sessions, source])
  const facilitatorLabels = useMemo(() => new Map([...SAMPLE_LABELS, ...sessions.map((s) => [s.facilitatorId, s.facilitatorLabel])]), [sessions])
  const appNotes = useMemo(() => notesFromSessions(sessions), [sessions])

  const prepared = useMemo(() => {
    try {
      if (source === 'file') return fileNotes ? prepareNotes(fileNotes.notes, { includeDrafts }) : null
      const pool = source === 'sample' ? SAMPLE_NOTES : appNotes
      const chosen = selectedCodes.size ? pool.filter((note) => selectedCodes.has(note.recording_id)) : pool
      return chosen.length ? prepareNotes(chosen, { includeDrafts }) : null
    } catch (error) {
      return { notes: [], skipped: { drafts: 0, empty: 0 }, error: error.message }
    }
  }, [source, fileNotes, appNotes, selectedCodes, includeDrafts])

  const selectedRun = useMemo(() => (selectedRunId ? readRun(selectedRunId) : null), [selectedRunId, runVersion])
  const running = Boolean(activeRunId())
  const interrupted = Boolean(selectedRun && selectedRun.status === 'running' && activeRunId() !== selectedRun.id)

  // every note the results might point to: the app's notes, the uploaded file and any opened tags
  const notesById = useMemo(() => {
    const map = new Map(appNotes.map((note) => [note.note_id, note]))
    for (const note of SAMPLE_NOTES) map.set(note.note_id, note)
    for (const note of fileNotes?.notes || []) map.set(note.note_id, note)
    for (const note of selectedRun?.file_notes || []) map.set(note.note_id, note)
    for (const tag of Object.values(selectedRun?.tags || {})) if (tag.text) map.set(tag.note_id, tag)
    return map
  }, [appNotes, fileNotes, selectedRun])
  const catalogueById = useMemo(() => new Map((catalogue?.features || []).map((feature) => [feature.id, feature])), [catalogue])

  const missingModels = ollama.status === 'ready' ? [MODELS.tagging, MODELS.catalogue].filter((model) => !ollama.models.some((name) => name === model || name === `${model}:latest`)) : []
  const blockers = [
    ollama.status !== 'ready' && 'Ollama is not running on this computer (step 1).',
    missingModels.length > 0 && `Install ${missingModels.join(' and ')} (step 1).`,
    !catalogue && 'Load the feature list (step 2).',
    (!prepared || !prepared.notes.length) && 'Choose notes to analyse (step 2).',
    prepared?.error,
  ].filter(Boolean)
  const canRun = !running && !blockers.length

  // picked recordings belong to one source, so switching source clears them
  function chooseSource(value) {
    setSource(value)
    setSelectedCodes(new Set())
  }

  function toggleCode(code) {
    setSelectedCodes((current) => {
      const next = new Set(current)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })
  }

  async function onNotesFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setInputError('')
    try {
      const buffer = await file.arrayBuffer()
      const notes = file.name.toLowerCase().endsWith('.json')
        ? notesFromJson(new TextDecoder().decode(buffer))
        : notesFromExportBook(XLSX.read(buffer, { type: 'array' }))
      setFileNotes({ label: file.name, notes, sha256: await sha256Hex(buffer) })
    } catch (error) {
      setInputError(`Could not read ${file.name}: ${error.message}`)
    }
  }

  async function onCatalogueFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setInputError('')
    try {
      const loaded = await catalogueFromFile(file)
      saveCatalogue(loaded)
      setCatalogue(loaded)
    } catch (error) {
      setInputError(`Could not read the feature list from ${file.name}: ${error.message}`)
    }
  }

  function launch(run, notes) {
    setSelectedRunId(run.id)
    startRun({ run, notes, catalogue, ollamaHost: host }).then(() => { setRuns(listRuns()); setRunVersion((n) => n + 1) })
  }

  async function onRun() {
    const notes = prepared.notes
    const annotationsHash = source === 'file' ? fileNotes.sha256 : await sha256Hex(new TextEncoder().encode(JSON.stringify(notes)))
    const fromFile = source === 'file'
    const fromSample = source === 'sample'
    const run = {
      id: newRunId(),
      source,
      label: fromFile ? `${notes.length} notes from ${fileNotes.label}` : fromSample ? `${notes.length} sample notes (fake)` : `${notes.length} notes ${previewMode ? 'from local preview' : 'saved in the app'}`,
      status: 'running',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      config: {
        model: MODELS.tagging,
        synthesisModel: MODELS.catalogue,
        checkModel: doubleCheck ? MODELS.check : undefined,
        includeDrafts,
        recordingCodes: [...selectedCodes],
        dataStatus: fromSample ? 'Synthetic sample notes invented for testing. Not research findings.' : previewMode && !fromFile ? 'Local preview notes saved in this browser. Not research findings.' : DEFAULT_DATA_STATUS,
        catalogue: { label: catalogue.label, sha256: catalogue.sha256 },
        annotations: { source: fromFile ? fileNotes.label : fromSample ? 'sample notes (fake)' : previewMode ? 'local preview' : 'app database', sha256: annotationsHash, skipped: prepared.skipped },
      },
      note_ids: notes.map((note) => note.note_id),
      // notes from a file are kept with the run so it can be resumed after the file is gone
      file_notes: fromFile ? notes : undefined,
      tags: {},
    }
    saveRun(run)
    setRuns(listRuns())
    launch(run, notes)
  }

  function onResume() {
    const run = readRun(selectedRun.id)
    if (catalogue?.sha256 !== run.config.catalogue.sha256) {
      setInputError(`To resume, load the same feature list this run started with (${run.config.catalogue.label}).`)
      return
    }
    const pool = run.file_notes || (run.source === 'sample' ? SAMPLE_NOTES : appNotes)
    const wanted = new Set(run.note_ids)
    const notes = pool.filter((note) => wanted.has(note.note_id))
    if (!notes.length) { setInputError('The notes for this run are no longer available.'); return }
    launch(run, notes)
  }

  // the choice of signals for model 2 is saved with the run, so it is still there after a reload
  // which flagged notes a person has checked, saved with the run
  function onReviewedChange(noteIds) {
    const run = readRun(selectedRun.id)
    run.reviewed_note_ids = noteIds
    saveRun(run)
    setRunVersion((n) => n + 1)
  }

  function onSelectionChange(excludedIds) {
    const run = readRun(selectedRun.id)
    run.excluded_signal_ids = excludedIds
    saveRun(run)
    setRuns(listRuns())
    setRunVersion((n) => n + 1)
  }

  function onDelete() {
    if (!window.confirm('Delete this run from this browser? This cannot be undone.')) return
    deleteRun(selectedRun.id)
    const remaining = listRuns()
    setRuns(remaining)
    setSelectedRunId(remaining[0]?.id || null)
  }

  async function onOpenFiles(event) {
    const files = [...(event.target.files || [])]
    event.target.value = ''
    if (!files.length) return
    setInputError('')
    try {
      const run = await importRunFiles(files)
      saveRun(run)
      setRuns(listRuns())
      setSelectedRunId(run.id)
    } catch (error) {
      setInputError(error.message)
    }
  }

  return <>
    <section className="page-intro aggregate-intro">
      <div>
        <div className="eyebrow">SIGNAL DISCOVERY</div>
        <h1>What did facilitators notice?</h1>
        <p className="intro-copy">Find which communication signals appear in facilitators' notes, grouped and ranked for the rubric. The result is the input for Model 2.</p>
      </div>
    </section>

    <div className="sd-steps">
      <ComputerCheck host={host} setHost={setHost} ollama={ollama} onCheck={checkOllama} />
      <InputsCard previewMode={previewMode} sessionsState={sessionsState} source={source} setSource={chooseSource} fileNotes={fileNotes} onNotesFile={onNotesFile} includeDrafts={includeDrafts} setIncludeDrafts={setIncludeDrafts} recordingCodes={recordingCodes} selectedCodes={selectedCodes} toggleCode={toggleCode} prepared={prepared} catalogue={catalogue} onCatalogueFile={onCatalogueFile} onForgetCatalogue={() => { forgetCatalogue(); setCatalogue(null) }} inputError={inputError} />
      <RunCard canRun={canRun} blockers={blockers} prepared={prepared} live={live} running={running} onRun={onRun} onStop={stopRun} doubleCheck={doubleCheck} setDoubleCheck={setDoubleCheck} />
    </div>

    <section className="sd-runs">
      <div className="dashboard-toolbar">
        <div><div className="section-kicker">SAVED IN THIS BROWSER</div><h2>Runs</h2></div>
        <div className="dashboard-actions">
          <input ref={openInput} className="visually-hidden" type="file" multiple accept=".json,.jsonl" onChange={onOpenFiles} />
          <button className="button button-secondary" type="button" onClick={() => openInput.current?.click()}>Open results from files</button>
        </div>
      </div>
      {runs.length
        ? <div className="sd-run-list">{runs.map((entry) => <button key={entry.id} type="button" className={entry.id === selectedRunId ? 'sd-run active' : 'sd-run'} onClick={() => setSelectedRunId(entry.id)}>
          <strong>{entry.label}</strong>
          <span>{new Date(entry.created_at).toLocaleString()}</span>
          <span><StatusBadge status={entry.status === 'running' && activeRunId() !== entry.id ? 'interrupted' : entry.source === 'imported' ? 'imported' : entry.status} />{entry.signal_count ? ` ${entry.selected_count ?? entry.signal_count} of ${entry.signal_count} signals for Model 2` : ''}</span>
        </button>)}</div>
        : <div className="queue-empty"><h3>No runs yet</h3><p>Run Signal Discovery above, or open the files from a command line run (signal_catalogue.json and tags.jsonl).</p></div>}
    </section>

    {selectedRun && <Results run={selectedRun} interrupted={interrupted} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} onResume={onResume} onDelete={onDelete} canResume={!running && ollama.status === 'ready'} onSelectionChange={onSelectionChange} onReviewedChange={onReviewedChange} onModel2={onModel2} />}
  </>
}
