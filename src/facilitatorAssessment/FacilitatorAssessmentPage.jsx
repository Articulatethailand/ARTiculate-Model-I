import React,{useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {getVideoAssessments,markUsage} from '../lib/scoringStore.js'
import {MODEL2_BATCH_LIMIT,compareAssessment,totalScore} from '../lib/rubricScoring.js'
import {DEMO_RECORDING_CODE,seedPreviewDemo} from '../lib/previewDemoData.js'
import './rubricWorkflow.css'
const pct=n=>`${n.toFixed(1)}%`
const num=n=>Number(n.toFixed(2))
export default function FacilitatorAssessmentPage({previewMode,previewRecordings=[]}){
  const [query,setQuery]=useState(''),[recording,setRecording]=useState(null),[data,setData]=useState(null),[rubricId,setRubricId]=useState(''),[selected,setSelected]=useState([]),[types,setTypes]=useState({}),[filter,setFilter]=useState('all'),[detail,setDetail]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
  const [refreshRequired,setRefreshRequired]=useState(false)
  const usageFor=id=>data?.usage.find(u=>u.assessment_id===id)
  const typeFor=id=>usageFor(id)?.kind==='benchmark'?'expert':usageFor(id)?.kind==='evaluation'?'new':types[id]||''
  const rubrics=data?.rubrics.filter(r=>data.rows.some(a=>a.rubric_id===r.id))||[],rubric=rubrics.find(r=>r.id===rubricId),rows=data?.rows.filter(r=>r.rubric_id===rubricId)||[],visible=rows.filter(r=>filter==='all'||typeFor(r.id)===filter)
  const experts=rows.filter(r=>usageFor(r.id)?.kind==='benchmark'),evaluated=rows.filter(r=>usageFor(r.id)?.kind==='evaluation')
  const unused=visible.filter(r=>!usageFor(r.id)),batch=unused.slice(0,MODEL2_BATCH_LIMIT)
  const blocked=busy||refreshRequired
  const resultFor=r=>{try{const ids=usageFor(r.id).expert_ids,refs=ids.map(id=>rows.find(a=>a.id===id));if(refs.some(x=>!x))return null;return compareAssessment(r,refs,rubric)}catch{return null}}
  async function search(e){e.preventDefault();await loadRecording(query)}
  async function loadDemo(){if(!previewMode)return;setQuery(DEMO_RECORDING_CODE);await loadRecording(DEMO_RECORDING_CODE,true)}
  async function loadRecording(code,seed=false){setBusy(true);setError('');setMessage('');setRefreshRequired(false);setRecording(null);setData(null);setSelected([]);setTypes({});setDetail('');setFilter('all');try{
    let r;if(previewMode)r=previewRecordings.find(r=>r.recording_code.toLowerCase()===code.trim().toLowerCase()||r.id===code.trim());else{const {data:found,error:err}=await supabase.from('recordings').select('id,recording_code,display_name').eq(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code.trim())?'id':'recording_code',code.trim()).maybeSingle();if(err)throw err;r=found}
    if(!r)throw new Error('Video not found')
    const fixture=seed&&previewMode?seedPreviewDemo(window.localStorage,r):null
    const d=await getVideoAssessments(previewMode,r.id)
    setRecording(r);setData(d);setRubricId(fixture?.rubricId||d.rows[0]?.rubric_id||'')
    if(fixture){setTypes(fixture.suggestedTypes);setMessage(fixture.notesAdded?'Demo scores and notes loaded':'Demo scores ready; existing notes preserved')}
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
  return <div className="rw-page"><header className="page-head"><h1>Facilitator Assessment</h1></header><form className="rw-search" onSubmit={search}><label className="rw-field rw-grow">Video ID{previewMode?<select value={query} onChange={e=>setQuery(e.target.value)} disabled={busy}><option value="">Select recording</option>{previewRecordings.map(r=><option key={r.id} value={r.recording_code}>{r.recording_code}</option>)}</select>:<input value={query} onChange={e=>setQuery(e.target.value)} disabled={busy}/>}</label><button className="button button-primary" disabled={busy||!query.trim()}>Search</button>{previewMode&&<button type="button" className="button button-secondary" disabled={busy} onClick={loadDemo}>Load demo data</button>}</form>
  {error&&<p className="save-error" role="alert">{error}</p>}{message&&<p className="rw-success" role="status">{message}</p>}
  {recording&&<section className="rw-section"><header className="rw-head"><div><h2>{recording.recording_code}</h2><p>{data.rows.length} submitted assessments</p></div>{rubrics.length>0&&<label className="rw-field">Rubric<select disabled={busy} value={rubricId} onChange={e=>{setRubricId(e.target.value);setSelected([]);setDetail('')}}>{rubrics.map(r=><option key={r.id} value={r.id}>{r.name} · {r.version}</option>)}</select></label>}</header>
  <button type="button" className="button button-secondary" disabled={busy} onClick={refreshAssessments}>Refresh assessments</button>
  {!rows.length?<p>No submitted scores</p>:<><div className="rw-toolbar rw-list-head"><div className="rw-tabs" aria-label="Filter facilitators">{[['all','All'],['expert','Expert'],['new','New']].map(([v,label])=><button type="button" key={v} aria-pressed={filter===v} className={filter===v?'active':''} onClick={()=>{setFilter(v);setSelected([])}}>{label}</button>)}</div><span>{experts.length} in benchmark</span></div>
  <div className="rw-overflow"><table className="rw-table"><thead><tr><th><input type="checkbox" aria-label={unused.length>MODEL2_BATCH_LIMIT?`Select first ${MODEL2_BATCH_LIMIT} unused assessments`:'Select all unused assessments'} disabled={blocked||!batch.length} checked={!!batch.length&&batch.every(r=>selected.includes(r.id))} onChange={e=>setSelected(e.target.checked?batch.map(r=>r.id):[])}/></th><th>Facilitator ID</th><th>Type</th><th>Score</th><th>Status</th><th/></tr></thead><tbody>{visible.map(r=><tr key={r.id}><td><input type="checkbox" aria-label={`Select ${r.facilitator_id}`} checked={selected.includes(r.id)} disabled={blocked||!!usageFor(r.id)||(!selected.includes(r.id)&&selected.length>=MODEL2_BATCH_LIMIT)} onChange={e=>setSelected(s=>e.target.checked?s.length<MODEL2_BATCH_LIMIT?[...s,r.id]:s:s.filter(id=>id!==r.id))}/></td><td className="rw-id">{r.facilitator_id}</td><td><select aria-label={`Type for ${r.facilitator_id}`} disabled={blocked||!!usageFor(r.id)} value={typeFor(r.id)} onChange={e=>setTypes(t=>({...t,[r.id]:e.target.value}))}><option value="">Select type</option><option value="expert">Expert</option><option value="new">New</option></select></td><td>{pct(totalScore(rubric,r.scores).percent)}</td><td>{usageFor(r.id)?.kind==='benchmark'?'Added':usageFor(r.id)?.kind==='evaluation'?'Evaluated':'Unused'}</td><td><button type="button" className="text-button" onClick={()=>setDetail(detail===r.id?'':r.id)}>View scores</button></td></tr>)}</tbody></table></div>
  {unused.length>MODEL2_BATCH_LIMIT&&<p className="rw-muted">Select up to {MODEL2_BATCH_LIMIT} assessments per action. Process the remaining assessments in another batch.</p>}
  <div className="rw-toolbar rw-actions"><span>{selected.length} selected</span><button type="button" className="button button-secondary" disabled={blocked||!selected.length||!selected.every(id=>typeFor(id)==='expert')} onClick={()=>apply('benchmark')}>Add to benchmark</button><button type="button" className="button button-primary" disabled={blocked||experts.length<2||!selected.length||!selected.every(id=>typeFor(id)==='new')} onClick={()=>apply('evaluation')}>Evaluate selected</button></div>{experts.length<2&&<p className="rw-muted">At least two expert assessments are needed to evaluate</p>}</>}
  </section>}
  {evaluated.length>0&&<section className="rw-section"><h2>Results</h2><div className="rw-overflow"><table className="rw-table"><thead><tr><th>Facilitator ID</th><th>Score</th><th>Expert score</th><th>Agreement</th><th>Credibility</th></tr></thead><tbody>{evaluated.map(r=>{const result=resultFor(r);if(!result)return <tr key={r.id}><td>{r.facilitator_id}</td><td colSpan={4}>Stored reference data unavailable</td></tr>;return <tr key={r.id}><td><button className="text-button rw-id" onClick={()=>setDetail(r.id)}>{r.facilitator_id}</button></td><td>{pct(result.score)}</td><td>{pct(result.expertPercent)}</td><td>{pct(result.agreement)}</td><td>{result.status}</td></tr>})}</tbody></table></div></section>}
  {detail&&rows.some(r=>r.id===detail)&&(()=>{const r=rows.find(r=>r.id===detail),result=usageFor(r.id)?.kind==='evaluation'?resultFor(r):null;return <section className="rw-section"><header className="rw-head"><h2>Component scores</h2><button type="button" className="text-button" onClick={()=>setDetail('')}>Close</button></header><p className="rw-id">{r.facilitator_id}</p><div className="rw-overflow"><table className="rw-table"><thead><tr><th>Component</th><th>Score</th>{result&&<><th>Expert mean</th><th>Agreement</th></>}</tr></thead><tbody>{rubric.components.map((c,i)=><tr key={c.id}><td>{c.label}</td><td>{r.scores[c.id]} / {c.max}</td>{result&&<><td>{num(result.components[i].reference)} / {c.max}</td><td>{pct(result.components[i].agreement)}</td></>}</tr>)}</tbody></table></div>{result&&<p className="rw-muted">{result.expertCount} independent experts · Agreement is exact matches across expert ratings, not a probability of credibility</p>}</section>})()}
  </div>
}
