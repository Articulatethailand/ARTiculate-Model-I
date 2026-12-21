import React,{useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {fetchAllRows} from '../lib/fetchAllRows.js'
import {getVideoAssessments,markUsage,saveReview} from '../lib/scoringStore.js'
import {MODEL2_BATCH_LIMIT,assessmentType,compareAssessment,totalScore} from '../lib/rubricScoring.js'
import {groupSignalComponents,isSignalRubric,rubricDisplayName,signalGroupScore} from '../lib/signalRubric.js'
import {REVIEW_OPTIONS,reviewLabel,currentReview} from '../lib/reviewDecisions.js'
import {DEMO_RECORDING_CODE,seedPreviewDemo} from '../lib/previewDemoData.js'
import './rubricWorkflow.css'
const pct=n=>`${n.toFixed(1)}%`
const num=n=>Number(n.toFixed(2))
function AssessmentDetails({rubric,assessment,result,facilitatorName,onClose}) {
  const binary = isSignalRubric(rubric)
  const resultsById = new Map((result?.components || []).map(component => [component.id, component]))
  const table = components => <div className="rw-overflow"><table className="rw-table"><thead><tr><th>{binary?'Signal':'Component'}</th><th>Score</th>{result&&<><th>Expert mean</th><th>Agreement</th></>}</tr></thead><tbody>{components.map(c=>{const comparison=resultsById.get(c.id);return <tr key={c.id}><td>{c.label}</td><td>{assessment.scores[c.id]} / {c.max}</td>{comparison&&<><td>{num(comparison.reference)} / {c.max}</td><td>{pct(comparison.agreement)}</td></>}</tr>})}</tbody></table></div>
  return <section className="rw-section"><header className="rw-head"><h2>{binary?'Signal scores':'Component scores'}</h2><button type="button" className="text-button" onClick={onClose}>Close</button></header><p className="rw-name" title={assessment.facilitator_id}>{facilitatorName}</p>{binary ? groupSignalComponents(rubric.components).map(group=>{const score=signalGroupScore(group,assessment.scores);return <section className="rw-signal-detail" aria-label={group.label} key={group.category}><header className="rw-signal-group-head"><h3>{group.label}</h3><span aria-label={`${group.label} score`}>{score.total} / {score.max}</span></header>{table(group.components)}</section>}) : table(rubric.components)}{result&&<p className="rw-muted">{result.expertCount} independent experts · Agreement is exact matches across expert ratings, not a probability of credibility</p>}</section>
}
export default function FacilitatorAssessmentPage({previewMode,previewRecordings=[],preferredRubricId=null}){
  const [query,setQuery]=useState(''),[recording,setRecording]=useState(null),[data,setData]=useState(null),[rubricId,setRubricId]=useState(''),[selected,setSelected]=useState([]),[filter,setFilter]=useState('all'),[detail,setDetail]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
  const [sharedRecordings,setSharedRecordings]=useState([]),[loadingRecordings,setLoadingRecordings]=useState(!previewMode),[recordingsError,setRecordingsError]=useState('')
  const recordingsRequest=useRef(0)
  const refreshRecordings=useCallback(async()=>{const request=++recordingsRequest.current;setLoadingRecordings(true);setRecordingsError('');try{
    const rows=await fetchAllRows(()=>supabase.from('recordings').select('id,recording_code,display_name').order('recording_code').order('id'))
    if(request===recordingsRequest.current)setSharedRecordings(rows)
  }catch(e){if(request===recordingsRequest.current)setRecordingsError(e.message)}finally{if(request===recordingsRequest.current)setLoadingRecordings(false)}},[])
  useEffect(()=>{if(!previewMode)refreshRecordings();return()=>{recordingsRequest.current++}},[previewMode,refreshRecordings])
  const recordings=previewMode?previewRecordings:sharedRecordings
  const [refreshRequired,setRefreshRequired]=useState(false)
  const usageFor=id=>data?.usage.find(u=>u.assessment_id===id)
  // Show a person's name when the profile is readable, otherwise their account ID.
  const nameFor=id=>data?.people?.[id]||id
  const typeFor=id=>assessmentType(data?.rows.find(r=>r.id===id),usageFor(id))
  const rubrics=data?.rubrics||[],rubric=rubrics.find(r=>r.id===rubricId),rows=data?.rows.filter(r=>r.rubric_id===rubricId)||[],visible=rows.filter(r=>filter==='all'||typeFor(r.id)===filter)
  const experts=rows.filter(r=>usageFor(r.id)?.kind==='benchmark'),evaluated=rows.filter(r=>usageFor(r.id)?.kind==='evaluation')
  const unused=visible.filter(r=>!usageFor(r.id)&&['expert','new'].includes(typeFor(r.id))),batch=unused.slice(0,MODEL2_BATCH_LIMIT)
  const blocked=busy||refreshRequired
  const resultFor=r=>{try{const ids=usageFor(r.id).expert_ids,refs=ids.map(id=>rows.find(a=>a.id===id));if(refs.some(x=>!x))return null;return compareAssessment(r,refs,rubric)}catch{return null}}
  async function search(e){e.preventDefault();await loadRecording(query)}
  async function loadDemo(){if(!previewMode)return;setQuery(DEMO_RECORDING_CODE);await loadRecording(DEMO_RECORDING_CODE,true)}
  async function loadRecording(code,seed=false){setBusy(true);setError('');setMessage('');setRefreshRequired(false);setRecording(null);setData(null);setSelected([]);setDetail('');setFilter('all');try{
    const r=recordings.find(r=>r.recording_code===code)
    if(!r)throw new Error('Video not found')
    const fixture=seed&&previewMode?seedPreviewDemo(window.localStorage,r):null
    const d=await getVideoAssessments(previewMode,r.id)
    setRecording(r);setData(d);setRubricId(fixture?.rubricId||(d.rubrics.some(x=>x.id===preferredRubricId)?preferredRubricId:null)||d.rows[0]?.rubric_id||d.rubrics[0]?.id||'')
    if(fixture)setMessage(fixture.notesAdded?'Demo scores and notes loaded':'Demo scores ready; existing notes preserved')
  }catch(e){setError(e.message)}finally{setBusy(false)}}
  async function refreshAssessments(){
    setBusy(true);setError('')
    try{setData(await getVideoAssessments(previewMode,recording.id));setSelected([]);setRefreshRequired(false)}
    catch(e){setError(`Could not refresh assessments. ${e.message}`)}finally{setBusy(false)}
  }
  async function apply(kind){
    if(blocked)return
    setBusy(true);setError('');setMessage('')
    let committed=false
    try{
      await markUsage(previewMode,selected,kind)
      committed=true;setRefreshRequired(true)
      if(kind==='evaluation')setDetail(selected[0])
      setSelected([]);setMessage(kind==='benchmark'?'Added to benchmark':'Evaluation saved')
      setData(await getVideoAssessments(previewMode,recording.id));setRefreshRequired(false)
    }catch(e){setError(committed?`The change was saved, but the list could not refresh. Refresh assessments before continuing. ${e.message}`:e.message)}finally{setBusy(false)}
  }
  const reviewFor=r=>currentReview(data?.reviews,usageFor(r.id))
  async function decide(row,value){
    if(blocked)return
    setBusy(true);setError('');setMessage('')
    let committed=false
    try{
      await saveReview(previewMode,usageFor(row.id),value,reviewFor(row)?.id)
      committed=true;setRefreshRequired(true)
      setData(await getVideoAssessments(previewMode,recording.id))
      setRefreshRequired(false);setMessage('Credibility decision saved')
    }catch(e){setError(committed?'Decision saved. Refresh assessments to see it.':e.message)}
    finally{setBusy(false)}
  }
  return <div className="rw-page"><header className="page-head"><h1>Facilitator Assessment</h1></header>{preferredRubricId&&<p className="rw-muted">Select a recording to view assessments for the confirmed signal rubric.</p>}<form className="rw-search" onSubmit={search}><label className="rw-field rw-grow">Recording<select value={query} onChange={e=>setQuery(e.target.value)} disabled={busy||loadingRecordings||Boolean(recordingsError)}><option value="">{loadingRecordings?'Loading recordings…':recordingsError?'Recordings unavailable':recordings.length?'Select recording':'No recordings available'}</option>{recordings.map(r=><option key={r.id} value={r.recording_code}>{r.recording_code}{r.display_name&&r.display_name!==r.recording_code?` — ${r.display_name}`:''}</option>)}</select></label><button className="button button-primary" disabled={busy||loadingRecordings||Boolean(recordingsError)||!recordings.some(r=>r.recording_code===query)}>Search</button>{previewMode?<button type="button" className="button button-secondary" disabled={busy} onClick={loadDemo}>Load demo data</button>:<button type="button" className="button button-secondary" disabled={busy||loadingRecordings} onClick={refreshRecordings}>Refresh recordings</button>}</form>
  {recordingsError&&<p className="save-error" role="alert">Could not load recordings: {recordingsError}. Use Refresh recordings to retry.</p>}
  {error&&<p className="save-error" role="alert">{error}</p>}{message&&<p className="rw-success" role="status">{message}</p>}
  {recording&&<section className="rw-section"><header className="rw-head"><div><h2>{recording.recording_code}</h2><p>{data.rows.length} submitted assessments</p></div>{rubrics.length>0&&<label className="rw-field">Rubric<select disabled={busy} value={rubricId} onChange={e=>{setRubricId(e.target.value);setSelected([]);setDetail('')}}>{rubrics.map(r=><option key={r.id} value={r.id}>{rubricDisplayName(r)}</option>)}</select></label>}</header>
  <button type="button" className="button button-secondary" disabled={busy} onClick={refreshAssessments}>Refresh assessments</button>
  {!previewMode&&rows.some(r=>!Object.hasOwn(r,'assessment_type'))&&<p className="save-error" role="alert">The shared database has not provided assessment roles. Apply the assessment-role migration before using these scores.</p>}
  {!rows.length?<p>No submitted scores</p>:<><p className="rw-muted">Types follow the account role when the score was submitted. For older scores, “role at setup” uses the account role when role tracking was added; the original role was not recorded.</p><div className="rw-toolbar rw-list-head"><div className="rw-tabs" aria-label="Filter facilitators">{[['all','All'],['expert','Expert'],['new','New']].map(([v,label])=><button type="button" key={v} aria-pressed={filter===v} className={filter===v?'active':''} onClick={()=>{setFilter(v);setSelected([])}}>{label}</button>)}</div><span>{experts.length} in benchmark</span></div>
  <div className="rw-overflow"><table className="rw-table"><thead><tr><th><input type="checkbox" aria-label={unused.length>MODEL2_BATCH_LIMIT?`Select first ${MODEL2_BATCH_LIMIT} unused assessments`:'Select all unused assessments'} disabled={blocked||!batch.length} checked={!!batch.length&&batch.every(r=>selected.includes(r.id))} onChange={e=>setSelected(e.target.checked?batch.map(r=>r.id):[])}/></th><th>Facilitator</th><th>Type</th><th>Score</th><th>Status</th><th/></tr></thead><tbody>{visible.map(r=><tr key={r.id}><td><input type="checkbox" aria-label={`Select ${nameFor(r.facilitator_id)}`} checked={selected.includes(r.id)} disabled={blocked||!!usageFor(r.id)||!['expert','new'].includes(typeFor(r.id))||(!selected.includes(r.id)&&selected.length>=MODEL2_BATCH_LIMIT)} onChange={e=>setSelected(s=>e.target.checked?s.length<MODEL2_BATCH_LIMIT?[...s,r.id]:s:s.filter(id=>id!==r.id))}/></td><td className="rw-name" title={r.facilitator_id}>{nameFor(r.facilitator_id)}</td><td><span aria-label={`Type for ${nameFor(r.facilitator_id)}`} title={r.type_source==='current_role'?'Based on the account role when role tracking was added; the role at submission was not recorded.':undefined}>{({expert:'Expert',new:'New',researcher:'Researcher',unknown:'Role unavailable'})[typeFor(r.id)]}{r.type_source==='current_role'?' (role at setup)':''}</span></td><td>{pct(totalScore(rubric,r.scores).percent)}</td><td>{usageFor(r.id)?.kind==='benchmark'?'Added':usageFor(r.id)?.kind==='evaluation'?'Evaluated':'Unused'}</td><td><button type="button" className="text-button" onClick={()=>setDetail(detail===r.id?'':r.id)}>View scores</button></td></tr>)}</tbody></table></div>
  {unused.length>MODEL2_BATCH_LIMIT&&<p className="rw-muted">Select up to {MODEL2_BATCH_LIMIT} assessments per action. Process the remaining assessments in another batch.</p>}
  <div className="rw-toolbar rw-actions"><span>{selected.length} selected</span><button type="button" className="button button-secondary" disabled={blocked||!selected.length||!selected.every(id=>typeFor(id)==='expert')} onClick={()=>apply('benchmark')}>Add to benchmark</button><button type="button" className="button button-primary" disabled={blocked||experts.length<2||!selected.length||!selected.every(id=>typeFor(id)==='new')} onClick={()=>apply('evaluation')}>Evaluate selected</button></div>{experts.length<2&&<p className="rw-muted">At least two expert assessments are needed to evaluate</p>}</>}
  </section>}
  {evaluated.length>0&&<section className="rw-section"><h2>Results</h2><div className="rw-overflow"><table className="rw-table"><thead><tr><th>Facilitator</th><th>Score</th><th>Expert score</th><th>Agreement</th><th>Credibility</th></tr></thead><tbody>{evaluated.map(r=>{const result=resultFor(r);if(!result)return <tr key={r.id}><td className="rw-name" title={r.facilitator_id}>{nameFor(r.facilitator_id)}</td><td colSpan={4}>Stored reference data unavailable</td></tr>;return <tr key={r.id}><td><button className="text-button rw-name" title={r.facilitator_id} onClick={()=>setDetail(r.id)}>{nameFor(r.facilitator_id)}</button></td><td>{pct(result.score)}</td><td>{pct(result.expertPercent)}</td><td>{pct(result.agreement)}</td><td>{reviewLabel(reviewFor(r)?.decision)}</td></tr>})}</tbody></table></div></section>}
  {detail&&rows.some(r=>r.id===detail)&&(()=>{const r=rows.find(r=>r.id===detail),result=usageFor(r.id)?.kind==='evaluation'?resultFor(r):null;return <><AssessmentDetails rubric={rubric} assessment={r} result={result} facilitatorName={nameFor(r.facilitator_id)} onClose={()=>setDetail('')}/>
    {result&&<section className="rw-section"><label className="rw-field">Researcher decision
      <select value={reviewFor(r)?.decision||'pending'} disabled={blocked} onChange={e=>decide(r,e.target.value)}>
        {REVIEW_OPTIONS.map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select></label><p className="rw-muted">{reviewFor(r)?`Reviewed by ${nameFor(reviewFor(r).reviewed_by)} · ${new Date(reviewFor(r).reviewed_at).toLocaleString()}`:'Choose a decision to save it for this evaluation'}</p></section>}</>})()}
  </div>
}
