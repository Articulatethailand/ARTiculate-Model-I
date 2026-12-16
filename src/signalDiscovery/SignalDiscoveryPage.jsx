import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { createSoclaasClient } from '../../model1/src/soclaas.js'
import { notesFromExportBook, notesFromJson, notesFromSample, notesFromSessions, prepareNotes } from '../../model1/src/notes.js'
import { evaluateRun, goldByNote } from '../../model1/src/evaluate.js'
import sampleAnnotations from '../../model1/sample-data/fake_annotations.json'
import bundledExample from '../../model1/sample-data/signal_discovery_example.json'
import { DEFAULT_DATA_STATUS } from '../../model1/src/defaults.js'
import { confirmSelection, confirmedSelection, lockedSelection, selectedIdsFor } from '../../model1/src/selection.js'
import { applySignalEdits, makeSignalEdit, SIGNAL_TEXT_MAX } from '../../model1/src/signalEdits.js'
import { signalRubricFromSelection } from '../lib/signalRubric.js'
import { publishSignalRubric } from '../lib/scoringStore.js'
import { findReviewItems } from '../../model1/src/review.js'
import { applyReviewEdits, suggestedFeatures } from '../../model1/src/reviewEdits.js'
import { featureObservation, newBehaviourObservation, withExampleInterpretations, withObservationEvidence } from '../../model1/src/observations.js'
import { openScoreSheetPrint, scoreSheetData } from './scoreSheet.js'
import { formatTime } from '../lib/annotationData'
import { loadAppSessions } from './appData.js'
import { builtInCatalogue, catalogueFromFile, forgetCatalogue, readSavedCatalogue, saveCatalogue, sha256Hex } from './catalogueSource.js'
// the feature list ships with the app, read as text so its hash matches the file
import builtInCatalogueText from '../../model1/catalogue/feature_catalogue.json?raw'
import { deleteRun, listRuns, newRunId, readRun, saveRun, summariseRun } from './runStore.js'
import { activeRunId, deleteServerRun, startRun, stopRun, subscribe } from './runner.js'
import { importRunFiles } from './importRun.js'
import './signalDiscovery.css'

// fake facilitator notes for trying things out, with expected answers to score sample runs against
const SAMPLE_NOTES = notesFromSample(sampleAnnotations)
const SAMPLE_LABELS = new Map(sampleAnnotations.facilitators.map((f) => [f.id, f.label]))
const SAMPLE_GOLD = goldByNote(sampleAnnotations)
const SAMPLE_RECORDINGS = [...new Set(SAMPLE_NOTES.map((note) => note.recording_id))].sort()
const EXAMPLE_PREFS_KEY = 'signal-discovery-example-preferences-v1'

function readExamplePreferences() {
  try {
    const value = JSON.parse(window.localStorage.getItem(EXAMPLE_PREFS_KEY) || '{}')
    return {
      excluded_signal_ids: Array.isArray(value.excluded_signal_ids) ? value.excluded_signal_ids : [],
      reviewed_note_ids: Array.isArray(value.reviewed_note_ids) ? value.reviewed_note_ids : [],
      selection_confirmation: value.selection_confirmation || null,
      review_edits: value.review_edits && typeof value.review_edits === 'object' ? value.review_edits : {},
      signal_edits: value.signal_edits && typeof value.signal_edits === 'object' && !Array.isArray(value.signal_edits) ? value.signal_edits : {},
      rubric_publication: value.rubric_publication || null,
    }
  } catch { return { excluded_signal_ids: [], reviewed_note_ids: [], review_edits: {}, signal_edits: {}, rubric_publication: null, selection_confirmation: null } }
}

function saveExamplePreferences(value) {
  try { window.localStorage.setItem(EXAMPLE_PREFS_KEY, JSON.stringify(value)); return true } catch { return false }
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

const VIEW_LABELS = { positive: 'Positive', negative: 'Negative', neutral: 'Neutral', unclear: 'Unclear', not_recorded: 'Not recorded' }
const OCCURRENCE_LABELS = { present: 'Present', absent: 'Absent', unclear: 'Unclear', not_recorded: 'Not recorded' }

function ObservationDetails({ observations, catalogueById }) {
  if (!observations?.length) return <p className="sd-observation-unavailable">The model’s interpretation was not recorded for this note.</p>
  return <div className="sd-observations">
    <span className="sd-label">Recorded interpretation of this note</span>
    {observations.map((observation, index) => {
      const feature = catalogueById.get(observation.feature_id)
      const subject = observation.source_type === 'new_behaviour'
        ? `New behaviour: ${observation.behaviour}`
        : `${observation.feature_id}${feature ? ` ${feature.name}` : ''}${feature?.linked_general_id ? ` (general feature: ${feature.linked_general_id})` : ''}`
      return <div className="sd-observation" key={`${observation.source_type}-${observation.feature_id || index}`}>
        <strong>{subject}</strong>
        <span>Behaviour: {OCCURRENCE_LABELS[observation.occurrence] || 'Not recorded'}</span>
        <span>Facilitator’s view: {VIEW_LABELS[observation.facilitator_view] || 'Not recorded'}</span>
        {observation.interpretation_source === 'manual_example' && <span>Manually labelled for this synthetic example</span>}
      </div>
    })}
    <p className="sd-observation-hint">“Present” or “absent” refers to the behaviour named above, not a score for the desired signal.</p>
  </div>
}

function StatusBadge({ status }) {
  const labels = { done: 'Finished', running: 'Running', stopped: 'Stopped', failed: 'Failed', interrupted: 'Interrupted', imported: 'Opened from files' }
  return <span className={`sd-status sd-status-${status}`}>{labels[status] || status}</span>
}

// 1. Check the local bridge configuration; actual API access is checked when a run starts.
function ComputerCheck({ api, onCheck }) {
  return <section className="sd-card">
    <div className="sd-card-head">
      <div><div className="section-kicker">STEP 1</div><h2>Check the AI connection</h2></div>
      <span className={`sd-light ${api.status === 'ready' ? 'sd-light-ok' : api.status === 'checking' ? 'sd-light-wait' : 'sd-light-bad'}`}>{api.status === 'ready' ? 'Configured' : api.status === 'checking' ? 'Checking...' : 'Not ready'}</span>
    </div>
    <p className="sd-help">Signal Discovery sends facilitator notes and the feature list to SOCLAAS for analysis. The API key stays on this computer. Check that the notes are approved for this use.</p>
    {api.status === 'ready' && <p className="sd-help">Configured model: <strong>{api.model}</strong>. API access is checked when the run starts.</p>}
    {api.status === 'error' && <div className="sd-fix">{api.error}</div>}
    <button className="button button-secondary" type="button" onClick={onCheck}>Check again</button>
  </section>
}

// 2. which notes and which feature list
function InputsCard({ previewMode, sessionsState, refreshSessions, versionDraft, cancelVersion, source, setSource, fileNotes, onNotesFile, includeDrafts, setIncludeDrafts, recordingCodes, selectedCodes, toggleCode, prepared, catalogue, onCatalogueFile, onForgetCatalogue, inputError }) {
  const notesInput = useRef(null)
  const catalogueInput = useRef(null)
  return <section className="sd-card">
    <div className="sd-card-head"><div><div className="section-kicker">STEP 2</div><h2>Choose the notes and the feature list</h2></div></div>
    {versionDraft && <div className="sd-info"><span className="sd-info-icon">i</span><span>Preparing an updated version of “{versionDraft.label}”. The confirmed version stays unchanged in this browser. This run analyses the selected notes again; earlier review decisions are not carried forward. Review the notes and feature list, then press Find signals. {prepared && !sessionsState.loading && `${prepared.notes.filter((note) => !versionDraft.noteIds.includes(note.note_id)).length} selected note(s) were not in the previous run.`} <button type="button" className="text-button" onClick={cancelVersion}>Cancel update</button></span></div>}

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
      <button className="button button-secondary" type="button" disabled={sessionsState.loading} onClick={refreshSessions}>Refresh saved notes</button>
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
function RunCard({ canRun, blockers, prepared, live, running, onRun, onStop }) {
  const percent = live.total ? Math.round((live.done / live.total) * 100) : 0
  const counting = live.stage === 'tagging'
  const stageLabels = { tagging: 'Reading notes', counting: 'Counting', grouping: 'Grouping into categories', writing: 'Writing signals' }
  return <section className="sd-card">
    <div className="sd-card-head"><div><div className="section-kicker">STEP 3</div><h2>Run</h2></div></div>
    {running
      ? <div className="sd-progress">
        <div className="sd-progress-top"><strong>{stageLabels[live.stage] || 'Working'}</strong><span>{counting ? `${live.done} of ${live.total} notes` : live.message}</span></div>
        <div className="sd-bar"><span style={{ width: `${counting ? percent : 100}%` }} className={counting ? '' : 'sd-bar-pulse'} /></div>
        {live.lastTag && <p className="sd-muted">Last note: {live.lastTag.recording_id} at {formatTime(live.lastTag.timestamp_seconds)} {'->'} {live.lastTag.features?.map((f) => f.feature_id).join(', ') || (live.lastTag.relevant === false ? 'off-topic' : 'nothing found')}</p>}
        <p className="sd-help">You can close this tab or use another app. Keep the local server running and this computer awake; return here to check progress.</p>
        <button className="button button-secondary" type="button" onClick={onStop}>Stop</button>
      </div>
      : <>
        <p className="sd-help">{prepared ? `${prepared.notes.length} notes selected. Processing time depends on the API.` : 'Choose the notes and the feature list first.'}</p>
        {blockers.length > 0 && <ul className="sd-blockers">{blockers.map((text) => <li key={text}>{text}</li>)}</ul>}
        <button className="button button-primary" type="button" disabled={!canRun} onClick={onRun}>Find signals</button>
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

function SignalEditDialog({ signal, originalSignal, savedEdit, onCancel, onSave }) {
  const [draft, setDraft] = useState(signal.signal)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const input = useRef(null)
  const editStart = useRef({ original: originalSignal.signal, expected: savedEdit || null })
  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement
    element.showModal()
    input.current?.focus()
    return () => {
      if (element.open) element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  function keepFocus(event) {
    if (event.key !== 'Tab') return
    const controls = [...dialog.current.querySelectorAll('button:not(:disabled), textarea:not(:disabled)')].filter((element) => element.getClientRects().length > 0)
    const first = controls[0], last = controls[controls.length - 1]
    if (!first) { event.preventDefault(); dialog.current.focus() }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  function save(event) {
    event.preventDefault()
    try { onSave(signal.signal_id, editStart.current.original, editStart.current.expected, draft); onCancel() }
    catch (failure) { setError(failure.message || 'Could not save this signal.') }
  }
  return <dialog ref={dialog} className="confirm-dialog sd-edit-dialog" tabIndex="-1" aria-labelledby="sd-edit-title" aria-describedby="sd-edit-help" onKeyDown={keepFocus} onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <form onSubmit={save}>
      <span className="sd-label">{signal.signal_id}</span><h2 id="sd-edit-title">Edit signal</h2>
      <label className="sd-label" htmlFor="sd-edit-wording">Signal wording</label>
      <textarea ref={input} id="sd-edit-wording" value={draft} maxLength={SIGNAL_TEXT_MAX} onChange={(event) => setDraft(event.target.value)} rows={4} />
      <p id="sd-edit-help">Keep one observable action and check that the linked notes support it. The importance score and evidence are not recalculated.</p>
      {savedEdit && <div className="sd-original-wording"><span className="sd-label">Original wording</span><p>{originalSignal.signal}</p><button className="text-button" type="button" onClick={() => setDraft(originalSignal.signal)}>Restore original</button></div>}
      {error && <p className="upload-error" role="alert">{error}</p>}
      <div className="confirm-actions"><button className="button button-secondary" type="button" onClick={onCancel}>Cancel</button><button className="button button-primary" type="submit" disabled={!draft.trim()}>Save signal</button></div>
    </form>
  </dialog>
}

function SignalRow({ signal, originalSignal, run, notesById, facilitatorLabels, catalogueById, selected, onToggle, reviewByNote, reviewed, locked, editMode, editing, onStartEdit, onCancelEdit, onSaveEdit }) {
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
  return <div className={`sd-signal-row${selected ? '' : ' sd-off'}${editMode ? ' sd-edit-mode' : ''}`}>
    <input className="sd-pick" type="checkbox" checked={selected} disabled={locked} onChange={onToggle} aria-label={`Send to Model 2: ${signal.signal}`} title={locked ? 'Selection locked' : 'Send to Model 2'} />
    <details className="sd-signal">
    <summary title={editMode ? 'Click to edit this signal' : undefined} aria-label={editMode ? `Edit ${signal.signal}` : undefined} onClick={(event) => { if (editMode) { event.preventDefault(); event.currentTarget.focus(); onStartEdit() } }}>
      <span className="sd-rank">{signal.rank}</span>
      <span className="sd-signal-text">{signal.signal}{signal.manual_edit && <span className="sd-new">Edited</span>}{signal.is_new_candidate && <span className="sd-new">New</span>}{doubts.size > 0 && <span className={open ? 'sd-flag' : 'sd-flag sd-flag-done'} title="Notes behind this signal that were flagged for review">{open ? `${open} to review` : 'Reviewed'}</span>}</span>
      <span className="sd-score" title="Importance from 1 to 5, set by the model"><span className="sd-score-bar"><span style={{ width: `${(signal.importance_score / 5) * 100}%` }} /></span>{signal.importance_score}</span>
      <span className="sd-counts">{signal.facilitator_count ?? '?'} facilitator{signal.facilitator_count === 1 ? '' : 's'} · {signal.recording_count ?? '?'} recording{signal.recording_count === 1 ? '' : 's'}</span>
    </summary>
    <div className="sd-signal-body">
      {signal.manual_edit && <div className="sd-signal-edit"><p><span className="sd-label">Original wording</span>{signal.manual_edit.original_signal}</p><p className="sd-help">The importance score and linked notes come from the original wording. Check that they still support your edit.</p></div>}
      {signal.importance_rationale && <p><span className="sd-label">Why this score</span>{signal.importance_rationale}</p>}
      {!!signal.source_feature_ids?.length && <div className="sd-sources"><span className="sd-label">From workbook features</span>{signal.source_feature_ids.map((id) => <span key={id} className="sd-feature">{id}{catalogueById.get(id) ? ` ${catalogueById.get(id).name}` : ''}{catalogueById.get(id)?.linked_general_id ? ` (general feature: ${catalogueById.get(id).linked_general_id})` : ''}</span>)}</div>}
      {!!signal.new_behaviours?.length && <div className="sd-sources"><span className="sd-label">Not in the workbook</span>{signal.new_behaviours.map((text) => <span key={text} className="sd-feature">{text}</span>)}</div>}
      {signal.observation_summary && <p className="sd-observation-summary"><span className="sd-label">Facilitator views in linked notes</span>{Object.entries(signal.observation_summary.facilitator_view).filter(([, count]) => count > 0).map(([view, count]) => `${VIEW_LABELS[view] || view}: ${count}`).join(' · ')}. A note can contain more than one view.{signal.observation_summary.unrecorded_note_count > 0 && ` ${signal.observation_summary.unrecorded_note_count} linked note(s) have no recorded interpretation.`}</p>}
      <span className="sd-label">Notes behind this signal</span>
      <div className="sd-evidence">
        {(signal.evidence_note_ids || []).map((id) => {
          const note = notesById.get(id)
          return <div key={id} className="sd-note">
            {note
              ? <><div className="sd-note-meta"><strong>{note.recording_id}</strong><span>{formatTime(note.timestamp_seconds)}</span><span>{facilitatorLabels.get(note.facilitator_id) || `Facilitator ${shortId(note.facilitator_id)}`}</span></div><p><Highlighted text={note.text} quotes={quotesByNote[id] || []} /></p></>
              : <p className="sd-muted">Note {shortId(id)} is not available here (it may have been deleted or came from another dataset).</p>}
            <ObservationDetails observations={(signal.evidence_observations || []).filter((observation) => observation.note_id === id)} catalogueById={catalogueById} />
            {doubts.has(id) && <ul className="sd-doubts">{doubts.get(id).map((reason) => <li key={reason.text}>{reason.text}</li>)}</ul>}
          </div>
        })}
      </div>
    </div>
    </details>
    {editing && !locked && <SignalEditDialog signal={signal} originalSignal={originalSignal} savedEdit={run.signal_edits?.[signal.signal_id]} onCancel={onCancelEdit} onSave={onSaveEdit} />}
  </div>
}

// ticks every signal in a category, shows a dash when only some are ticked
function CategoryPick({ ids, selected, onChange, label, locked }) {
  const box = useRef(null)
  const count = ids.filter((id) => selected.has(id)).length
  useEffect(() => { if (box.current) box.current.indeterminate = count > 0 && count < ids.length }, [count, ids.length])
  return <input ref={box} className="sd-pick" type="checkbox" checked={count === ids.length} disabled={locked} onChange={() => onChange(ids, count < ids.length)} aria-label={`Send all of ${label} to Model 2`} title={locked ? 'Selection locked' : 'Send this whole category to Model 2'} />
}

const REASON_LABELS = { second_opinion: 'Second check disagrees', doubt: 'Model unsure', possible: 'Possible match needs review', quote: 'Quote not in note', new: 'Not in the Excel', failed: 'Could not read' }

function PossibleMatchesPanel({ run, notesById, catalogueById, reviewByNote, edits, onEditChange }) {
  const entries = Object.values(run.tags || {}).filter((tag) => tag.possible_features?.length)
  if (!entries.length) return null
  return <details className="sd-review">
    <summary><span className="sd-review-title">Possible matches</span><span className="sd-muted">{entries.length} note{entries.length === 1 ? '' : 's'}</span></summary>
    <div className="sd-review-body">
      <p className="sd-help">These are uncertain extra matches, not counted in signals or the Model 2 catalogue unless you choose to count one and then rebuild. A possible match that needs review also appears under Needs review.</p>
      {entries.map((tag) => {
        const note = notesById.get(tag.note_id)
        const review = reviewByNote.get(tag.note_id)
        return <div className="sd-review-item" key={tag.note_id}>
          <div className="sd-note-meta"><strong>{tag.recording_id || note?.recording_id}</strong><span>{formatTime(tag.timestamp_seconds ?? note?.timestamp_seconds ?? 0)}</span></div>
          <p className="sd-review-note">{note?.text || tag.text || `Note ${shortId(tag.note_id)} is not available here.`}</p>
          <ul className="sd-doubts">{tag.possible_features.map((feature) => <li key={feature.feature_id}>
            <span className="sd-reason-kind">{feature.feature_id}{catalogueById.get(feature.feature_id) ? ` ${catalogueById.get(feature.feature_id).name}` : ''}</span>
            {feature.doubt}{review?.reasons.some((reason) => reason.kind === 'possible' && reason.feature_id === feature.feature_id) ? ' (Needs review)' : ''}
            {feature.evidence && <> <span>Evidence: “{feature.evidence}”{feature.evidence_verified === false ? ' (quote not verified)' : ''}</span></>}
          </li>)}</ul>
          {onEditChange && !tag.reviewed && <NoteDecisions noteId={tag.note_id} tag={run.tags[tag.note_id]} edit={edits[tag.note_id]} catalogueById={catalogueById} onChange={onEditChange} />}
        </div>
      })}
    </div>
  </details>
}

// what a researcher decides for one note: keep, change or remove each match the model gave,
// count a possible match, keep or drop a new behaviour, or add a feature the model missed.
// decisions are only used in the rebuild once the note is marked as reviewed
function NoteDecisions({ noteId, tag, edit = {}, catalogueById, onChange }) {
  if (!tag || tag.error) return null
  const set = (patch) => onChange(noteId, { ...edit, ...patch })
  const all = [...catalogueById.values()]
  const own = new Set((tag.features || []).map((found) => found.feature_id))
  const added = edit.added || []
  const label = (id) => `${id}${catalogueById.get(id) ? ` ${catalogueById.get(id).name}` : ''}`
  return <div className="sd-decisions">
    <span className="sd-label">Your decision</span>
    {(tag.features || []).map((found) => {
      const suggestions = suggestedFeatures(found, tag, catalogueById)
      const skip = new Set([found.feature_id, ...suggestions])
      return <label key={found.feature_id} className="sd-decision">
        <span>{label(found.feature_id)}{found.evidence_verified === false ? ' (quote not in the note, keeping it counts it)' : ''}</span>
        <select value={edit.features?.[found.feature_id] || 'keep'} onChange={(event) => set({ features: { ...edit.features, [found.feature_id]: event.target.value } })} aria-label={`Decision for ${found.feature_id}`}>
          <option value="keep">Keep</option>
          {suggestions.length > 0 && <optgroup label="Change to a suggested feature">{suggestions.map((id) => <option key={id} value={`change:${id}`}>Change to {label(id)}{own.has(id) ? ' (already on this note, merges them)' : ''}</option>)}</optgroup>}
          <option value="remove">Remove, it does not fit</option>
          <optgroup label="Change to another feature">{all.filter((feature) => !skip.has(feature.id)).map((feature) => <option key={feature.id} value={`change:${feature.id}`}>Change to {label(feature.id)}</option>)}</optgroup>
        </select>
      </label>
    })}
    {(tag.possible_features || []).map((match) => <label key={`possible-${match.feature_id}`} className="sd-decision">
      <span>Possible {label(match.feature_id)}</span>
      <select value={edit.possible?.[match.feature_id] || 'leave'} onChange={(event) => set({ possible: { ...edit.possible, [match.feature_id]: event.target.value } })} aria-label={`Decision for possible ${match.feature_id}`}>
        <option value="leave">Not a match</option>
        <option value="count">It's a match, count it</option>
      </select>
    </label>)}
    {tag.new_behaviour && <label className="sd-decision">
      <span>New behaviour: {tag.new_behaviour}</span>
      <select value={edit.new_behaviour || 'keep'} onChange={(event) => set({ new_behaviour: event.target.value })} aria-label="Decision for the new behaviour">
        <option value="keep">Keep as a new behaviour</option>
        <option value="drop">Drop it, not a real behaviour</option>
      </select>
    </label>}
    {added.map((id) => <div key={`added-${id}`} className="sd-decision"><span>{label(id)} (added by you)</span><button className="button button-secondary sd-small-button" type="button" onClick={() => set({ added: added.filter((other) => other !== id) })} aria-label={`Remove ${id}, added by you`}>Remove</button></div>)}
    <label className="sd-decision">
      <span>Add a feature the model missed</span>
      <select value="" onChange={(event) => event.target.value && set({ added: [...added, event.target.value] })} aria-label="Add a feature">
        <option value="">Choose a feature...</option>
        {all.filter((feature) => !own.has(feature.id) && !added.includes(feature.id)).map((feature) => <option key={feature.id} value={feature.id}>{label(feature.id)}</option>)}
      </select>
    </label>
  </div>
}

// makes a new run from the reviewed tags: counting, grouping, writing and scoring again, no re-reading
function RebuildCard({ changes, unused, reviewedCount, canRebuild, blocker, onRebuild }) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  return <div className="sd-rebuild">
    <div>
      <strong>Rebuild signals from your review</strong>
      <p className="sd-help">{reviewedCount ? `${plural(reviewedCount, 'note')} marked as reviewed, ${plural(changes.length, 'change')}. ` : 'Make your decisions on the notes above, then mark them as reviewed. '}The features are counted again from your decisions, then the model groups them and writes and scores the signals again. Notes are not read again. This makes a new run and keeps this one.</p>
      {changes.length > 0 && <details className="sd-changes"><summary>Show the changes</summary><ul>{changes.map((item, i) => <li key={i}><span className="sd-muted">Note {shortId(item.note_id)}:</span> {item.change}</li>)}</ul></details>}
      {unused > 0 && <p className="sd-unused">{plural(unused, 'change')} on notes not marked as reviewed will not be used.</p>}
      {blocker && <p className="sd-muted">{blocker}</p>}
    </div>
    <button className="button button-primary" type="button" disabled={!canRebuild} onClick={onRebuild}>Rebuild signals</button>
  </div>
}

// notes flagged for a person to check, with their decisions and a tick to mark each one reviewed
function ReviewPanel({ items, run, notesById, facilitatorLabels, catalogueById, reviewed, onReviewedChange, edits, onEditChange }) {
  const [showDone, setShowDone] = useState(false)
  // notes worked on during this visit stay in the list, so a note does not vanish halfway through
  const [touched, setTouched] = useState(() => new Set())
  const touch = (id) => setTouched((current) => (current.has(id) ? current : new Set(current).add(id)))
  const left = items.filter((item) => !reviewed.has(item.note_id))
  const shown = showDone ? items : items.filter((item) => !reviewed.has(item.note_id) || touched.has(item.note_id))
  const decide = (id, edit) => { touch(id); onEditChange(id, edit) }
  const toggle = (id) => {
    touch(id)
    const next = new Set(reviewed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onReviewedChange([...next])
  }
  return <details className="sd-review" open={left.length > 0}>
    <summary>
      <span className="sd-review-title">Needs review</span>
      <span className="sd-muted">{left.length} of {items.length} flagged note{items.length === 1 ? '' : 's'} still to check</span>
    </summary>
    <div className="sd-review-body">
      {onEditChange && <p className="sd-help">For each note, keep, change or remove the model's matches, then press Mark as reviewed. Only notes marked as reviewed are changed when you rebuild; on those, anything you left as it is counts as confirmed and is not flagged again. When you are done, press Rebuild signals below.</p>}
      <div className="sd-review-tools"><label className="sd-toggle"><input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> Show notes already reviewed</label></div>
      {!shown.length && <p className="sd-muted">{items.length ? 'Every flagged note has been reviewed.' : 'Nothing was flagged.'}</p>}
      {shown.map((item) => {
        const note = notesById.get(item.note_id)
        const tag = run.tags?.[item.note_id]
        const observations = (tag?.features || []).map((feature) => featureObservation(item.note_id, feature))
        if (tag?.new_behaviour) observations.push(newBehaviourObservation({ ...tag, note_id: item.note_id }))
        return <div key={item.note_id} className={reviewed.has(item.note_id) ? 'sd-review-item sd-review-done' : 'sd-review-item'}>
          <div className="sd-note-meta"><strong>{item.recording_id || note?.recording_id}</strong><span>{formatTime(item.timestamp_seconds ?? note?.timestamp_seconds ?? 0)}</span><span>{facilitatorLabels.get(item.facilitator_id) || `Facilitator ${shortId(item.facilitator_id)}`}</span></div>
          <p className="sd-review-note">{note ? <Highlighted text={note.text} quotes={(tag?.features || []).map((f) => f.evidence)} /> : <span className="sd-muted">Note {shortId(item.note_id)} is not available here.</span>}</p>
          <div className="sd-sources"><span className="sd-label">Catalogue matches</span>{item.feature_ids.length ? item.feature_ids.map((id) => <span key={id} className="sd-feature">{id}{catalogueById.get(id) ? ` ${catalogueById.get(id).name}` : ''}{catalogueById.get(id)?.linked_general_id ? ` (general feature: ${catalogueById.get(id).linked_general_id})` : ''}</span>) : <span className="sd-muted">No catalogue match{tag?.new_behaviour ? '; a new behaviour was identified.' : '.'}</span>}</div>
          <ObservationDetails observations={observations} catalogueById={catalogueById} />
          <ul className="sd-doubts">{item.reasons.map((reason) => <li key={reason.text}><span className="sd-reason-kind">{REASON_LABELS[reason.kind] || reason.kind}</span>{reason.text}</li>)}</ul>
          {onEditChange && <NoteDecisions noteId={item.note_id} tag={tag} edit={edits[item.note_id]} catalogueById={catalogueById} onChange={decide} />}
          <div className="sd-review-actions">{reviewed.has(item.note_id)
            ? <><span className="sd-flag sd-flag-done">Reviewed</span><button className="button button-secondary sd-small-button" type="button" onClick={() => toggle(item.note_id)}>Undo</button></>
            : <button className="button button-primary sd-small-button" type="button" onClick={() => toggle(item.note_id)}>Mark as reviewed</button>}</div>
        </div>
      })}
    </div>
  </details>
}

function Results({ run, previewMode, interrupted, notesById, facilitatorLabels, catalogueById, onResume, onDelete, canResume, onSelectionChange, onConfirmationChange, onRubricPublished, onUnlockSelection, onSignalEditChange, onDiscardStaleSignalEdits, onReviewedChange, onEditChange, onRebuild, rebuildBlocker, onPrepareVersion, running, onModel2 }) {
  const [sheetError, setSheetError] = useState('')
  const [exportingWord, setExportingWord] = useState(false)
  const [exportingExcel, setExportingExcel] = useState(false)
  const [editingSignalId, setEditingSignalId] = useState(null)
  const [editMode, setEditMode] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const publishInFlight = useRef(false)
  const confirmInFlight = useRef(false)
  const modelOutput = useMemo(() => withObservationEvidence(run.output, run.tags || {}), [run.output, run.tags])
  const { catalogue: output, staleIds } = useMemo(() => applySignalEdits(modelOutput, run.signal_edits || {}), [modelOutput, run.signal_edits])
  const originalSignals = new Map((modelOutput?.categories || []).flatMap((category) => category.signals.map((signal) => [signal.signal_id, signal])))
  // app runs keep the flags worked out during the run, opened or older runs work them out from their tags
  const reviewItems = output ? (run.review || findReviewItems(Object.values(run.tags || {}), run.checks || {}, catalogueById)) : []
  const reviewByNote = new Map(reviewItems.map((item) => [item.note_id, item]))
  const evaluation = run.evaluation || (output && run.source === 'sample' ? evaluateRun(Object.values(run.tags || {}), SAMPLE_GOLD) : null)
  const reviewed = new Set(run.reviewed_note_ids || [])
  const edits = run.review_edits || {}
  const pendingChanges = useMemo(() => output ? applyReviewEdits(run.tags || {}, { reviewedIds: run.reviewed_note_ids || [], edits: run.review_edits || {}, features: catalogueById, notesById }).changes : [], [output, run.tags, run.reviewed_note_ids, run.review_edits, catalogueById, notesById])
  const unusedChanges = useMemo(() => output ? applyReviewEdits(run.tags || {}, { reviewedIds: Object.keys(run.review_edits || {}).filter((id) => !(run.reviewed_note_ids || []).includes(id)), edits: run.review_edits || {}, features: catalogueById, notesById }).changes.length : 0, [output, run.tags, run.reviewed_note_ids, run.review_edits, catalogueById, notesById])
  const locked = Boolean(run.selection_confirmation)
  useEffect(() => { setEditingSignalId(null); setEditMode(false) }, [run.id, locked])
  const confirmed = lockedSelection(run.selection_confirmation)
  const publication = run.rubric_publication?.confirmed_at === run.selection_confirmation?.confirmed_at ? run.rubric_publication : null
  const sourceSelectedIds = output ? selectedIdsFor(output, run.excluded_signal_ids) : []
  const sourceMatches = confirmedSelection(output, sourceSelectedIds, run.selection_confirmation)
  const displayOutput = confirmed || output
  const selectedIds = confirmed ? selectedIdsFor(confirmed) : sourceSelectedIds
  const selected = new Set(selectedIds)
  const allIds = displayOutput ? selectedIdsFor(displayOutput) : []
  // the run stores what was left out, so this turns a set of ticked ids back into that list
  const setSelected = (next) => { if (!locked) onSelectionChange(allIds.filter((id) => !next.has(id))) }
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
  const totalSignals = confirmed?.selection?.total_signals ?? allIds.length
  const handoffFilename = `signal_catalogue_${run.id}${selectedIds.length < totalSignals ? `_${selectedIds.length}-signals` : ''}.json`
  const saveRubric = async (confirmation, preparedRubric) => {
    if (publishInFlight.current) return
    publishInFlight.current = true
    setPublishing(true)
    try {
      const rubric = preparedRubric || await signalRubricFromSelection(confirmation.catalogue, run.id, { createdAt: run.created_at || confirmation.confirmed_at })
      const rubricId = await publishSignalRubric(previewMode, rubric)
      if (!rubricId) throw new Error('The rubric service returned no ID.')
      onRubricPublished(confirmation, { rubric_id: rubricId, version: rubric.version, name: rubric.name, storage: previewMode ? 'preview' : 'supabase' })
      setSheetError('')
    } catch (error) {
      setSheetError(`The selection is locked locally, but the rubric was not confirmed saved to Model 2: ${error.message}. You can retry below.`)
    } finally { publishInFlight.current = false; setPublishing(false) }
  }
  const confirmAndExport = async () => {
    try {
      if (publishInFlight.current || confirmInFlight.current) return
      confirmInFlight.current = true
      setPublishing(true)
      setSheetError('')
      if (editingSignalId) throw new Error('Save or cancel the open signal edit before confirming.')
      if (staleIds.length) throw new Error('Discard outdated signal edits before confirming.')
      const confirmation = confirmSelection(output, selectedIds)
      const rubric = await signalRubricFromSelection(confirmation.catalogue, run.id, { createdAt: run.created_at || confirmation.confirmed_at })
      onConfirmationChange(confirmation)
      download(handoffFilename, confirmation.catalogue)
      await saveRubric(confirmation, rubric)
    } catch (error) { setSheetError(error.message || 'Could not confirm and export the selection.') }
    finally { confirmInFlight.current = false; if (!publishInFlight.current) setPublishing(false) }
  }
  const unlockSelection = () => {
    try { setSheetError(''); onUnlockSelection() }
    catch (error) { setSheetError(error.message || 'Could not unlock the selection.') }
  }
  const printScoreSheet = () => {
    try { setSheetError(''); openScoreSheetPrint(scoreSheetData(confirmed, selectedIdsFor(confirmed))) }
    catch (error) { setSheetError(error.message || 'Could not open the score sheet.') }
  }
  const downloadScoreSheet = async () => {
    try {
      setSheetError(''); setExportingWord(true)
      const sheet = scoreSheetData(confirmed, selectedIdsFor(confirmed))
      const { createScoreSheetWord } = await import('./scoreSheetWord.js')
      const blob = await createScoreSheetWord(sheet)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = `score_sheet_${run.id}.docx`; document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { setSheetError(error.message || 'Could not create the Word score sheet.') }
    finally { setExportingWord(false) }
  }
  const downloadExcelChecklist = async () => {
    try {
      setSheetError(''); setExportingExcel(true)
      const sheet = scoreSheetData(confirmed, selectedIdsFor(confirmed))
      const { createScoreSheetExcel } = await import('./scoreSheetExcel.js')
      const bytes = createScoreSheetExcel(sheet)
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      const link = document.createElement('a')
      link.href = url; link.download = `signal_checklist_${run.id}.xlsx`; document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { setSheetError(error.message || 'Could not create the Excel checklist.') }
    finally { setExportingExcel(false) }
  }
  const totals = run.totals || {}
  const provenance = output?.provenance || {}
  const signals = displayOutput ? displayOutput.categories.reduce((sum, category) => sum + category.signals.length, 0) : 0
  const status = interrupted ? 'interrupted' : run.source === 'imported' ? 'imported' : run.status
  return <section className="sd-results">
    <div className="sd-results-head">
      <div>
        <h2>{run.label}</h2>
        <div className="sd-run-meta"><StatusBadge status={status} /><span>{new Date(run.created_at).toLocaleString()}</span>{provenance.tagging_model && <span>{provenance.tagging_model} + {provenance.synthesis_model}</span>}</div>
      </div>
      <div className="dashboard-actions">
        {(status === 'stopped' || status === 'failed' || status === 'interrupted') && <button className="button button-primary" type="button" disabled={!canResume || locked} onClick={onResume}>Resume</button>}
        {output && <button className="button button-secondary" type="button" onClick={() => download(`signal_discovery_run_${run.id}.json`, { signal_catalogue: output, model_signal_catalogue: modelOutput, signal_edits: run.signal_edits || {}, for_model_2: confirmed, tags: Object.values(run.tags || {}), totals: run.totals || null, run_log: run.runLog || null, evaluation: run.evaluation || null, reviewed_from: run.config?.reviewedFrom || null, review_changes: run.review_changes || null })}>Download everything</button>}
        {onDelete && <button className="button button-secondary" type="button" disabled={locked} onClick={onDelete}>Delete</button>}
      </div>
    </div>

    {run.error && <div className="upload-error" role="alert">{run.error}</div>}
    {!output && !run.error && <p className="sd-muted">{status === 'running' ? 'Results appear here when the run finishes.' : `${Object.keys(run.tags || {}).length} of ${run.note_ids?.length || 0} notes were read before this run stopped.`}</p>}

    {output && <>
      {run.bundled && <p className="sd-help">This example is included with the app and uses invented notes. It was generated before the second pass was removed. No API key is needed to view or download it.</p>}
      <div className="sd-tiles">
        {[
          ['Notes read', provenance.notes_analysed],
          ['Facilitators', provenance.facilitators],
          ['Recordings', provenance.recordings],
          ['Categories', displayOutput.categories.length],
          ['Signals', signals],
          ['Notes to review', reviewItems.filter((item) => !reviewed.has(item.note_id)).length],
        ].map(([label, value]) => <div key={label} className="sd-tile"><strong>{value ?? '?'}</strong><span>{label}</span></div>)}
      </div>
      <div className="sd-info"><span className="sd-info-icon">i</span><span>{output.data_status} Signal wording, supporting notes and importance scores are the model's judgement and need facilitator review{totals.unverified_tags ? `. ${totals.unverified_tags} tag(s) were left out because the quoted words were not in the note` : ''}{totals.irrelevant_notes ? `. ${totals.irrelevant_notes} note(s) were off-topic` : ''}.</span></div>
      {run.runLog?.warnings?.length > 0 && <details className="sd-info sd-rebuilt"><summary><span className="sd-info-icon">i</span>Signal generation notes ({run.runLog.warnings.length})</summary><ul>{run.runLog.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></details>}
      {!locked && staleIds.length > 0 && <div className="upload-error" role="alert">The original result changed for {staleIds.join(', ')}, so those edits cannot be safely applied. <button className="text-button" type="button" onClick={() => { try { onDiscardStaleSignalEdits(); setSheetError('') } catch (error) { setSheetError(error.message) } }}>Discard outdated edits</button> before confirming.</div>}
      {run.config?.reviewedFrom && <details className="sd-info sd-rebuilt"><summary><span className="sd-info-icon">i</span>Rebuilt after a review of “{run.config.reviewedFrom.label}”: {run.config.reviewedFrom.changes} change{run.config.reviewedFrom.changes === 1 ? '' : 's'} from {run.config.reviewedFrom.notes_reviewed} reviewed note{run.config.reviewedFrom.notes_reviewed === 1 ? '' : 's'}.</summary>{run.review_changes?.length > 0 && <ul>{run.review_changes.map((item, i) => <li key={i}><span className="sd-muted">Note {shortId(item.note_id)}:</span> {item.change}</li>)}</ul>}</details>}
      {(run.config?.versionFrom || provenance.version_from) && <div className="sd-info"><span className="sd-info-icon">i</span><span>Updated from confirmed version “{(run.config?.versionFrom || provenance.version_from).label}”. This run includes {(run.config?.versionFrom || provenance.version_from).new_notes} note(s) that were not in the previous run. Review and confirm this version separately.</span></div>}
      {evaluation && <div className="sd-eval">Against the fake answers: precision {Math.round(evaluation.precision * 100)}%, recall {Math.round(evaluation.recall * 100)}%, F1 {Math.round(evaluation.f1 * 100)}% over {evaluation.notes} notes.</div>}
      <ReviewPanel items={reviewItems} run={run} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} reviewed={reviewed} onReviewedChange={onReviewedChange} edits={edits} onEditChange={onRebuild ? onEditChange : null} />
      <PossibleMatchesPanel run={run} notesById={notesById} catalogueById={catalogueById} reviewByNote={reviewByNote} edits={edits} onEditChange={onRebuild ? onEditChange : null} />
      {onRebuild && <RebuildCard changes={pendingChanges} unused={unusedChanges} reviewedCount={reviewed.size} canRebuild={!rebuildBlocker && reviewed.size > 0} blocker={rebuildBlocker} onRebuild={onRebuild} />}
      <div className="sd-pickbar">
        <span>{locked ? <><strong>{selectedIds.length}</strong> signals locked for Model 2. Use <strong>Unlock selection (testing)</strong> below to edit them.</> : editMode ? <>Select a signal to edit. Click Edit again to finish.</> : <><strong>{selectedIds.length}</strong> of {allIds.length} signals will go to Model 2. Tick the ones to keep.</>}</span>
        <span className="sd-pickbar-actions">
          <button className="button button-secondary sd-small-button sd-edit-toggle" type="button" aria-pressed={editMode} disabled={locked} onClick={() => setEditMode((current) => !current)}>Edit</button>
          <button className="text-button" type="button" disabled={locked} onClick={() => setSelected(new Set(allIds))}>Select all</button>
          <button className="text-button" type="button" disabled={locked} onClick={() => setSelected(new Set())}>Clear all</button>
        </span>
      </div>
      {editingSignalId && <p className="sd-help">Save or cancel the open edit before confirming your selection.</p>}
      {displayOutput.categories.map((category) => {
        const ids = category.signals.map((signal) => signal.signal_id)
        const kept = ids.filter((id) => selected.has(id)).length
        return <div key={category.category_id} className="sd-category">
          <div className="sd-category-head"><CategoryPick ids={ids} selected={selected} onChange={setMany} label={category.category} locked={locked} /><span className="sd-cat-id">{category.category_id}</span><h3>{category.category}</h3><span className="sd-muted">{kept} of {ids.length} signal{ids.length === 1 ? '' : 's'} selected</span></div>
          {category.signals.map((signal) => <SignalRow key={signal.signal_id} signal={signal} originalSignal={originalSignals.get(signal.signal_id) || signal} run={run} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} selected={selected.has(signal.signal_id)} onToggle={() => toggle(signal.signal_id)} reviewByNote={reviewByNote} reviewed={reviewed} locked={locked} editMode={editMode && !locked} editing={editingSignalId === signal.signal_id} onStartEdit={() => setEditingSignalId(signal.signal_id)} onCancelEdit={() => setEditingSignalId(null)} onSaveEdit={onSignalEditChange} />)}
        </div>
      })}
      <div className="sd-score-export sd-confirm-export">
        <div><strong>{locked ? 'Selection locked' : 'Confirm and lock your selection'}</strong><p>{confirmed ? `${selectedIds.length} signals are locked in this browser. Unlocking for testing does not change a rubric already saved to Model 2.` : locked ? 'The locked selection could not be read from browser storage. Unlock it to choose signals again.' : 'Confirming locks the selection, downloads the JSON file and saves the selected signals as a Model 2 rubric.'}</p>{confirmed && <p role="status">{publishing ? 'Saving rubric…' : publication ? (publication.storage === 'preview' ? 'Rubric saved in this browser’s preview.' : 'Rubric saved to Supabase and available in Model 2.') : 'Rubric not yet saved to Model 2. Use Save to Model 2 to retry.'}</p>}{confirmed && !sourceMatches && <p>The original run changed after locking. Downloads use the locked selection.</p>}</div>
        <div className="sd-score-export-actions">
          {confirmed && <><button className="button button-secondary" type="button" onClick={() => download(handoffFilename, confirmed)}>Download Model 2 file again</button>{!publication && <button className="button button-secondary" type="button" disabled={publishing} onClick={() => saveRubric(run.selection_confirmation)}>{publishing ? 'Saving…' : 'Save to Model 2'}</button>}{run.source === 'app' && <button className="button button-secondary" type="button" disabled={running || publishing} onClick={() => onPrepareVersion(run)}>Prepare updated version</button>}{onModel2 && publication && <button className="button button-secondary" type="button" onClick={() => onModel2({ rubricId: publication.rubric_id })}>Open in Model 2</button>}</>}
          {locked ? <button className="button button-secondary" type="button" disabled={publishing} onClick={unlockSelection}>Unlock selection (testing)</button> : <button className="button button-primary" type="button" disabled={publishing || !selectedIds.length || Boolean(editingSignalId) || staleIds.length > 0} onClick={confirmAndExport}>Confirm, lock &amp; export for Model 2 ({selectedIds.length})</button>}
        </div>
      </div>
      {confirmed && <div className="sd-score-export">
        <div><strong>Signal checklist</strong><p>Export all confirmed signals with checkboxes and comments.</p></div>
        <div className="sd-score-export-actions">
          <button className="button button-secondary" type="button" onClick={printScoreSheet}>Print / Save as PDF</button>
          <button className="button button-secondary" type="button" disabled={exportingWord} onClick={downloadScoreSheet}>{exportingWord ? 'Preparing Word…' : 'Download Word'}</button>
          <button className="button button-secondary" type="button" disabled={exportingExcel} onClick={downloadExcelChecklist}>{exportingExcel ? 'Preparing Excel…' : 'Download Excel'}</button>
        </div>
      </div>}
      {sheetError && <div className="upload-error" role="alert">{sheetError}</div>}
    </>}
  </section>
}

export default function SignalDiscoveryPage({ previewMode = false, onModel2 }) {
  const [api, setApi] = useState({ status: 'checking', model: '', error: '' })
  const [sessionsState, setSessionsState] = useState({ loading: true, error: '', sessions: [] })
  const [source, setSource] = useState('app')
  const [fileNotes, setFileNotes] = useState(null)
  const [includeDrafts, setIncludeDrafts] = useState(false)
  const [selectedCodes, setSelectedCodes] = useState(() => new Set())
  const [catalogue, setCatalogue] = useState(() => readSavedCatalogue())
  const [versionDraft, setVersionDraft] = useState(null)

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
  const [examplePreferences, setExamplePreferences] = useState(readExamplePreferences)
  const [selectedRunId, setSelectedRunId] = useState(() => listRuns()[0]?.id || bundledExample.id)
  const [live, setLive] = useState({ stage: 'idle', done: 0, total: 0 })
  const [runVersion, setRunVersion] = useState(0)
  const openInput = useRef(null)
  const sessionsRequest = useRef(0)

  const checkApi = useCallback(async () => {
    setApi((current) => ({ ...current, status: 'checking', error: '' }))
    try {
      const { model } = await createSoclaasClient().status()
      setApi({ status: 'ready', model, error: '' })
    } catch (error) {
      setApi({ status: 'error', model: '', error: error.message })
    }
  }, [])

  useEffect(() => { checkApi() }, [checkApi])

  useEffect(() => {
    let active = true
    const request = ++sessionsRequest.current
    loadAppSessions({ previewMode })
      .then((sessions) => active && request === sessionsRequest.current && setSessionsState({ loading: false, error: '', sessions }))
      .catch((error) => active && request === sessionsRequest.current && setSessionsState({ loading: false, error: error.message, sessions: [] }))
    return () => { active = false }
  }, [previewMode])

  // follow the runner, and refresh the saved runs whenever it reports progress
  useEffect(() => subscribe((state) => { setLive(state); setRuns(listRuns()); setRunVersion((n) => n + 1) }), [])

  // A lock set in another tab must be reflected before further editing here.
  useEffect(() => {
    const changed = (event) => {
      if (!event.key || event.key === EXAMPLE_PREFS_KEY) setExamplePreferences(readExamplePreferences())
      if (!event.key || event.key.startsWith('signal-discovery-run')) { setRuns(listRuns()); setRunVersion((n) => n + 1) }
    }
    window.addEventListener('storage', changed)
    // Another tab may have written after the initial render, before this
    // listener was attached. Reconcile once so that update is not missed.
    changed({ key: null })
    return () => window.removeEventListener('storage', changed)
  }, [])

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

  const exampleRun = useMemo(() => ({ ...withExampleInterpretations(bundledExample), ...examplePreferences }), [examplePreferences])
  const selectedRun = useMemo(() => selectedRunId === bundledExample.id ? exampleRun : selectedRunId ? readRun(selectedRunId) : null, [selectedRunId, runVersion, exampleRun])
  const displayedRuns = [...runs.filter((run) => run.id !== bundledExample.id), summariseRun(exampleRun)]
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

  const blockers = [
    api.status !== 'ready' && 'Configure the SOCLAAS connection (step 1).',
    !catalogue && 'Load the feature list (step 2).',
    source === 'app' && sessionsState.loading && 'Wait for saved notes to finish loading.',
    source === 'app' && sessionsState.error && 'Could not load the saved notes. Refresh them before running.',
    (!prepared || !prepared.notes.length) && 'Choose notes to analyse (step 2).',
    prepared?.error,
  ].filter(Boolean)
  const canRun = !running && !blockers.length

  // picked recordings belong to one source, so switching source clears them
  function chooseSource(value) {
    setSource(value)
    setSelectedCodes(new Set())
    if (value !== 'app') setVersionDraft(null)
  }

  async function refreshSessions() {
    const request = ++sessionsRequest.current
    setSessionsState((current) => ({ ...current, loading: true, error: '' }))
    try {
      const sessions = await loadAppSessions({ previewMode })
      if (request === sessionsRequest.current) setSessionsState({ loading: false, error: '', sessions })
    } catch (error) {
      if (request === sessionsRequest.current) setSessionsState((current) => ({ ...current, loading: false, error: error.message }))
    }
  }

  async function onPrepareVersion(from) {
    if (!lockedSelection(from.selection_confirmation) || from.source !== 'app') return
    setInputError('')
    setVersionDraft({ run_id: from.id, label: from.label, confirmed_at: from.selection_confirmation.confirmed_at, noteIds: from.note_ids || Object.keys(from.tags || {}) })
    setSource('app')
    setSelectedCodes(new Set(from.config?.recordingCodes || []))
    setIncludeDrafts(Boolean(from.config?.includeDrafts))
    await refreshSessions()
    document.getElementById('signal-version-inputs')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
    startRun({ run, notes, catalogue }).then(() => { setRuns(listRuns()); setRunVersion((n) => n + 1) })
  }

  async function onRun() {
    setInputError('')
    const notes = prepared.notes
    if (versionDraft) {
      const previous = readRun(versionDraft.run_id)
      if (!lockedSelection(previous?.selection_confirmation) || previous.selection_confirmation.confirmed_at !== versionDraft.confirmed_at) {
        setInputError('The previous version is no longer confirmed. Confirm it again before preparing an update.')
        return
      }
    }
    const annotationsHash = source === 'file' ? fileNotes.sha256 : await sha256Hex(new TextEncoder().encode(JSON.stringify(notes)))
    const fromFile = source === 'file'
    const fromSample = source === 'sample'
    const run = {
      id: newRunId(),
      source,
      label: versionDraft ? `${versionDraft.label} (updated)` : fromFile ? `${notes.length} notes from ${fileNotes.label}` : fromSample ? `${notes.length} sample notes (fake)` : `${notes.length} notes ${previewMode ? 'from local preview' : 'saved in the app'}`,
      status: 'running',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      config: {
        model: api.model,
        synthesisModel: api.model,
        includeDrafts,
        recordingCodes: [...selectedCodes],
        dataStatus: fromSample ? 'Synthetic sample notes invented for testing. Not research findings.' : previewMode && !fromFile ? 'Local preview notes saved in this browser. Not research findings.' : DEFAULT_DATA_STATUS,
        catalogue: { label: catalogue.label, sha256: catalogue.sha256 },
        annotations: { source: fromFile ? fileNotes.label : fromSample ? 'sample notes (fake)' : previewMode ? 'local preview' : 'app database', sha256: annotationsHash, skipped: prepared.skipped },
        ...(versionDraft ? { versionFrom: { run_id: versionDraft.run_id, label: versionDraft.label, confirmed_at: versionDraft.confirmed_at, new_notes: notes.filter((note) => !versionDraft.noteIds.includes(note.note_id)).length } } : {}),
      },
      note_ids: notes.map((note) => note.note_id),
      // notes from a file are kept with the run so it can be resumed after the file is gone
      file_notes: fromFile ? notes : undefined,
      tags: {},
    }
    try { saveRun(run) } catch (error) { setInputError(error.message); return }
    setVersionDraft(null)
    setRuns(listRuns())
    launch(run, notes)
  }

  function onResume() {
    const run = readRun(selectedRun.id)
    if (run?.selection_confirmation) { setInputError('This run is locked and cannot be resumed.'); return }
    if ([run.config.model, run.config.synthesisModel].filter(Boolean).some((model) => model !== api.model)) {
      setInputError('This run used a different model. Start a new run with the configured SOCLAAS model.')
      return
    }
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
    if (selectedRun.bundled) {
      const next = { ...readExamplePreferences(), reviewed_note_ids: noteIds }
      setExamplePreferences(next)
      saveExamplePreferences(next)
      return
    }
    const run = readRun(selectedRun.id)
    run.reviewed_note_ids = noteIds
    saveRun(run)
    setRunVersion((n) => n + 1)
  }

  // a decision on a note is saved with the run. it does not tick the note as reviewed, that is the researcher's call
  function onEditChange(noteId, edit) {
    if (selectedRun.bundled) {
      const preferences = readExamplePreferences()
      const next = { ...preferences, review_edits: { ...preferences.review_edits, [noteId]: edit } }
      setExamplePreferences(next)
      saveExamplePreferences(next)
      return
    }
    const run = readRun(selectedRun.id)
    run.review_edits = { ...run.review_edits, [noteId]: edit }
    saveRun(run)
    setRunVersion((n) => n + 1)
  }

  const rebuildBlocker = [
    api.status !== 'ready' && 'Configure the SOCLAAS connection (step 1) to rebuild.',
    running && 'Wait for the current run to finish before rebuilding.',
    !catalogue && 'Load the feature list (step 2) to rebuild.',
  ].filter(Boolean)[0] || ''

  // makes a new run from the reviewed tags. every note counts as already read, so the server goes
  // straight to counting, grouping, writing and scoring
  async function onRebuild() {
    const from = selectedRun
    setInputError('')
    const tagged = Object.values(from.tags || {})
    const wanted = new Set(from.note_ids || tagged.map((tag) => tag.note_id))
    const pool = from.file_notes || (from.source === 'sample' ? SAMPLE_NOTES : appNotes)
    const byId = new Map(pool.filter((note) => wanted.has(note.note_id)).map((note) => [note.note_id, note]))
    // runs opened from files carry their note text in the tags
    for (const tag of tagged) if (!byId.has(tag.note_id) && tag.text) byId.set(tag.note_id, { note_id: tag.note_id, recording_id: tag.recording_id, facilitator_id: tag.facilitator_id, timestamp_seconds: tag.timestamp_seconds, session_status: 'completed', text: tag.text })
    const notes = [...wanted].map((id) => byId.get(id)).filter(Boolean)
    if (notes.length < wanted.size) { setInputError(`The notes for this run are not all available here (${notes.length} of ${wanted.size}), so it cannot be rebuilt.`); return }
    const { tags, changes } = applyReviewEdits(from.tags || {}, { reviewedIds: from.reviewed_note_ids || [], edits: from.review_edits || {}, features: catalogueById, notesById })
    const unknown = [...new Set(Object.values(tags).flatMap((tag) => (tag.features || []).map((found) => found.feature_id)).filter((id) => !catalogueById.has(id)))]
    if (unknown.length) { setInputError(`The loaded feature list does not have ${unknown.join(', ')}. Load the feature list this run used, then rebuild.`); return }
    // the server adds the note text back from the notes, so it is not stored twice
    const withoutText = Object.fromEntries(Object.entries(tags).map(([id, { text, ...rest }]) => [id, rest]))
    const run = {
      id: newRunId(),
      source: from.source === 'imported' ? 'file' : from.source,
      label: `${String(from.label).replace(/ \(after review\)$/, '')} (after review)`,
      status: 'running',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      config: {
        model: api.model,
        synthesisModel: api.model,
        includeDrafts: from.config?.includeDrafts || false,
        recordingCodes: from.config?.recordingCodes || [],
        dataStatus: from.config?.dataStatus || from.output?.data_status || DEFAULT_DATA_STATUS,
        catalogue: { label: catalogue.label, sha256: catalogue.sha256 },
        annotations: from.config?.annotations || { source: `notes from ${from.label}`, sha256: await sha256Hex(new TextEncoder().encode(JSON.stringify(notes))) },
        reviewedFrom: { run_id: from.id, label: from.label, notes_reviewed: (from.reviewed_note_ids || []).length, changes: changes.length },
      },
      note_ids: notes.map((note) => note.note_id),
      file_notes: notes,
      review_changes: changes,
      tags: withoutText,
    }
    saveRun(run)
    setRuns(listRuns())
    launch(run, notes)
  }

  function onSelectionChange(excludedIds) {
    const current = selectedRun.bundled ? readExamplePreferences() : readRun(selectedRun.id)
    if (!current || current.selection_confirmation) {
      if (selectedRun.bundled) setExamplePreferences(readExamplePreferences())
      else setRunVersion((n) => n + 1)
      return
    }
    const previous = new Set(current.excluded_signal_ids || [])
    if (previous.size === excludedIds.length && excludedIds.every((id) => previous.has(id))) return
    if (selectedRun.bundled) {
      const next = { ...current, excluded_signal_ids: excludedIds, selection_confirmation: null }
      setExamplePreferences(next)
      saveExamplePreferences(next)
      return
    }
    current.excluded_signal_ids = excludedIds
    current.selection_confirmation = null
    saveRun(current)
    setRuns(listRuns())
    setRunVersion((n) => n + 1)
  }

  function signalEditTarget() {
    const current = selectedRun.bundled ? readExamplePreferences() : readRun(selectedRun.id)
    if (!current) throw new Error('This run is no longer available in the browser.')
    if (current.selection_confirmation) throw new Error('This selection is locked. Unlock it before editing.')
    const source = selectedRun.bundled ? { ...withExampleInterpretations(bundledExample), ...current } : current
    const output = withObservationEvidence(source.output, source.tags || {})
    if (!output) throw new Error('This run has no signals to edit.')
    return { current, output }
  }

  function saveSignalEditPreferences(current, signalEdits) {
    if (selectedRun.bundled) {
      const next = { ...current, signal_edits: signalEdits }
      if (!saveExamplePreferences(next)) throw new Error('Could not save this edit in the browser. Free up storage and try again.')
      setExamplePreferences(next)
    } else {
      saveRun({ ...current, signal_edits: signalEdits })
      setRunVersion((n) => n + 1)
    }
  }

  function onSignalEditChange(id, original, expected, text) {
    const { current, output } = signalEditTarget()
    const latest = output.categories.flatMap((category) => category.signals).find((signal) => signal.signal_id === id)
    if (!latest || latest.signal !== original) throw new Error('The original signal changed. Close the editor and check it again.')
    if (JSON.stringify(current.signal_edits?.[id] || null) !== JSON.stringify(expected)) throw new Error('This signal was edited in another tab. Close the editor and check the latest wording.')
    const edit = makeSignalEdit(original, text)
    const signalEdits = { ...(current.signal_edits || {}) }
    if (edit) signalEdits[id] = edit
    else delete signalEdits[id]
    saveSignalEditPreferences(current, signalEdits)
  }

  function onDiscardStaleSignalEdits() {
    const { current, output } = signalEditTarget()
    const { staleIds } = applySignalEdits(output, current.signal_edits || {})
    const signalEdits = { ...(current.signal_edits || {}) }
    staleIds.forEach((id) => delete signalEdits[id])
    saveSignalEditPreferences(current, signalEdits)
  }

  function onConfirmationChange(confirmation) {
    if (selectedRun.bundled) {
      const preferences = readExamplePreferences()
      if (preferences.selection_confirmation) throw new Error('This run is already locked. Reload to see the locked selection.')
      const latest = { ...withExampleInterpretations(bundledExample), ...preferences }
      const { catalogue: latestOutput, staleIds } = applySignalEdits(withObservationEvidence(latest.output, latest.tags || {}), preferences.signal_edits || {})
      if (staleIds.length) throw new Error('Some signal edits are outdated. Review them before confirming.')
      if (!confirmedSelection(latestOutput, selectedIdsFor(latestOutput, preferences.excluded_signal_ids), confirmation)) throw new Error('The selection changed in another tab. Reload and check it before confirming.')
      const next = { ...preferences, selection_confirmation: confirmation, rubric_publication: null }
      if (!saveExamplePreferences(next)) throw new Error('Could not save your confirmation in this browser. Free up browser storage and try again.')
      setExamplePreferences(next)
      return
    }
    const run = readRun(selectedRun.id)
    if (!run) throw new Error('This run is no longer available in the browser.')
    if (run.selection_confirmation) throw new Error('This run is already locked. Reload to see the locked selection.')
    const { catalogue: latestOutput, staleIds } = applySignalEdits(withObservationEvidence(run.output, run.tags || {}), run.signal_edits || {})
    if (staleIds.length) throw new Error('Some signal edits are outdated. Review them before confirming.')
    if (!latestOutput || !confirmedSelection(latestOutput, selectedIdsFor(latestOutput, run.excluded_signal_ids), confirmation)) throw new Error('The run or selection changed. Reload and check it before confirming.')
    run.selection_confirmation = confirmation
    run.rubric_publication = null
    saveRun(run)
    setRunVersion((n) => n + 1)
  }

  function onRubricPublished(confirmation, publication) {
    const current = selectedRun.bundled ? readExamplePreferences() : readRun(selectedRun.id)
    if (!current || JSON.stringify(current.selection_confirmation) !== JSON.stringify(confirmation)) throw new Error('The rubric was saved, but this selection changed while saving. Confirm the current selection to save its own version')
    const next = { ...current, rubric_publication: { ...publication, confirmed_at: confirmation.confirmed_at } }
    if (selectedRun.bundled) {
      if (!saveExamplePreferences(next)) throw new Error('The rubric was saved, but this browser could not record it')
      setExamplePreferences(next)
    } else {
      saveRun(next)
      setRunVersion((n) => n + 1)
    }
  }

  function onUnlockSelection() {
    if (selectedRun.bundled) {
      const next = { ...readExamplePreferences(), selection_confirmation: null, rubric_publication: null }
      if (!saveExamplePreferences(next)) throw new Error('Could not save the unlocked selection in this browser.')
      setExamplePreferences(next)
      return
    }
    const run = readRun(selectedRun.id)
    if (!run) throw new Error('This run is no longer available in the browser.')
    run.selection_confirmation = null
    run.rubric_publication = null
    saveRun(run)
    setRunVersion((n) => n + 1)
  }

  async function onDelete() {
    if (readRun(selectedRun.id)?.selection_confirmation) { setInputError('This run is locked and cannot be deleted here.'); return }
    if (!window.confirm('Delete this run from this computer and browser? This cannot be undone.')) return
    try {
      if (selectedRun.source !== 'imported') await deleteServerRun(selectedRun.id)
    } catch (error) { setInputError(`Could not delete the saved run: ${error.message}`); return }
    deleteRun(selectedRun.id)
    const remaining = listRuns()
    setRuns(remaining)
    setSelectedRunId(remaining[0]?.id || bundledExample.id)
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
    <header className="page-head">
      <div>
        <h1>Signal Discovery</h1>
        <p className="page-sub">Find which communication signals appear in facilitators' notes, grouped and ranked for the rubric. The result feeds Model 2.</p>
      </div>
    </header>

    <div className="sd-steps" id="signal-version-inputs">
      <ComputerCheck api={api} onCheck={checkApi} />
      <InputsCard previewMode={previewMode} sessionsState={sessionsState} refreshSessions={refreshSessions} versionDraft={versionDraft} cancelVersion={() => setVersionDraft(null)} source={source} setSource={chooseSource} fileNotes={fileNotes} onNotesFile={onNotesFile} includeDrafts={includeDrafts} setIncludeDrafts={setIncludeDrafts} recordingCodes={recordingCodes} selectedCodes={selectedCodes} toggleCode={toggleCode} prepared={prepared} catalogue={catalogue} onCatalogueFile={onCatalogueFile} onForgetCatalogue={() => { forgetCatalogue(); setCatalogue(null) }} inputError={inputError} />
      <RunCard canRun={canRun} blockers={blockers} prepared={prepared} live={live} running={running} onRun={onRun} onStop={stopRun} />
    </div>

    <section className="sd-runs">
      <div className="dashboard-toolbar">
        <div><h2>Runs</h2></div>
        <div className="dashboard-actions">
          <input ref={openInput} className="visually-hidden" type="file" multiple accept=".json,.jsonl" onChange={onOpenFiles} />
          <button className="button button-secondary" type="button" onClick={() => openInput.current?.click()}>Open results from files</button>
        </div>
      </div>
      <div className="sd-run-list">{displayedRuns.map((entry) => <button key={entry.id} type="button" className={entry.id === selectedRunId ? 'sd-run active' : 'sd-run'} onClick={() => setSelectedRunId(entry.id)}>
          <strong>{entry.label}</strong>
          <span>{new Date(entry.created_at).toLocaleString()}</span>
          <span><StatusBadge status={entry.status === 'running' && activeRunId() !== entry.id ? 'interrupted' : entry.source === 'imported' ? 'imported' : entry.status} />{entry.signal_count ? ` ${entry.selected_count ?? entry.signal_count} of ${entry.signal_count} signals for Model 2` : ''}</span>
        </button>)}</div>
    </section>

    {selectedRun && <Results key={selectedRun.id} run={selectedRun} previewMode={previewMode} interrupted={interrupted} notesById={notesById} facilitatorLabels={facilitatorLabels} catalogueById={catalogueById} onResume={onResume} onDelete={selectedRun.bundled ? null : onDelete} canResume={!running && api.status === 'ready'} onSelectionChange={onSelectionChange} onConfirmationChange={onConfirmationChange} onRubricPublished={onRubricPublished} onUnlockSelection={onUnlockSelection} onSignalEditChange={onSignalEditChange} onDiscardStaleSignalEdits={onDiscardStaleSignalEdits} onReviewedChange={onReviewedChange} onEditChange={onEditChange} onRebuild={onRebuild} rebuildBlocker={rebuildBlocker} onPrepareVersion={onPrepareVersion} running={running} onModel2={onModel2} />}
  </>
}
