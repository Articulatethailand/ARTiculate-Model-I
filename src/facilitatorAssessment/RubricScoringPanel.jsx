import React,{useEffect,useState} from 'react'
import * as XLSX from 'xlsx'
import {getRubrics,importRubric,getOwnScores,submitScores} from '../lib/scoringStore.js'
import './rubricWorkflow.css'
import {EXAMPLE_RUBRIC as template} from '../lib/previewDemoData.js'
import {validateScores} from '../lib/rubricScoring.js'
function downloadTemplate(){const url=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='rubric_example.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function readRubric(file){
  if(file.name.toLowerCase().endsWith('.json'))return JSON.parse(await file.text())
  const wb=XLSX.read(await file.arrayBuffer(),{type:'array'}), rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''})
  if(!rows.length||rows.some(r=>r.name!==rows[0].name||r.version!==rows[0].version))throw new Error('Use one rubric name and version per file')
  return {name:rows[0].name,version:rows[0].version,components:rows.map(r=>({id:r.id,label:r.label,max:r.max}))}
}
export default function RubricScoringPanel({recordingId,facilitatorId,previewMode,onDirty}){
  const [previewId,setPreviewId]=useState(''), [rubrics,setRubrics]=useState([]),[rubricId,setRubricId]=useState(''),[scores,setScores]=useState({}),[submitted,setSubmitted]=useState([]),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('')
  const actor=previewMode?previewId.trim():facilitatorId
  const rubric=rubrics.find(r=>r.id===rubricId), saved=submitted.find(r=>r.rubric_id===rubricId)
  const dirty=Object.keys(scores).length>0&&!saved
  useEffect(()=>{onDirty(dirty);return ()=>onDirty(false)},[dirty,onDirty])
  useEffect(()=>{let current=true;setLoading(true);setError('');setScores({});setSubmitted([]);Promise.all([getRubrics(previewMode),actor?getOwnScores(previewMode,recordingId,actor):Promise.resolve([])]).then(([r,s])=>{if(current){setRubrics(r);setSubmitted(s);setLoading(false)}}).catch(e=>{if(current){setError(e.message);setLoading(false)}});return()=>{current=false}},[actor,recordingId,previewMode])
  async function upload(file){if(!file)return;setBusy(true);setError('');setMessage('');try{const id=await importRubric(previewMode,await readRubric(file));setRubrics(await getRubrics(previewMode));setRubricId(id);setScores({})}catch(e){setError(e.message)}finally{setBusy(false)}}
  async function submit(){
    setBusy(true);setError('');setMessage('')
    try{
      const savedScores=validateScores(rubric,scores)
      const id=await submitScores(previewMode,recordingId,actor,rubric,savedScores)
      // The write is acknowledged and submissions are immutable. Show that
      // exact snapshot immediately; a later read must not turn success into retry.
      setSubmitted(current=>[...current.filter(r=>r.rubric_id!==rubric.id),{id,rubric_id:rubric.id,scores:savedScores}])
      setScores({});setMessage('Scores submitted')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const values=saved?saved.scores:scores, max=rubric?.components.reduce((n,c)=>n+c.max,0)||0, total=rubric?.components.reduce((n,c)=>n+Number(values[c.id]||0),0)||0
  const complete=rubric?.components.every(c=>values[c.id]!==''&&values[c.id]!=null&&Number.isInteger(Number(values[c.id]))&&Number(values[c.id])>=0&&Number(values[c.id])<=c.max)
  const canChange=()=>!dirty||window.confirm('Discard unsubmitted rubric scores?')
  return <section className="panel rubric-scoring" aria-label="Rubric scoring"><header className="rw-head"><h2>Rubric scoring</h2></header><div className="rw-body">
    {previewMode&&<label className="rw-field">Preview facilitator ID<input value={previewId} disabled={busy} onChange={e=>{if(canChange()){setPreviewId(e.target.value);setScores({});setMessage('')}}}/></label>}
    <div className="rw-toolbar"><label className="rw-field rw-grow">Rubric<select value={rubricId} disabled={busy||loading} onChange={e=>{if(canChange()){setRubricId(e.target.value);setScores({});setMessage('')}}}><option value="">Select rubric</option>{rubrics.map(r=><option key={r.id} value={r.id}>{r.name} · {r.version}</option>)}</select></label><label className="button button-secondary rw-file">Import rubric<input type="file" accept=".json,.csv,.xlsx" disabled={busy||loading} onChange={e=>{const f=e.target.files[0];e.target.value='';if(canChange())upload(f)}}/></label></div>
    <button type="button" className="text-button" onClick={downloadTemplate}>Rubric template</button>
    {error&&<p role="alert" className="save-error">{error}</p>}{message&&<p role="status" className="rw-success">{message}</p>}
    {rubric&&<><table className="rw-table"><thead><tr><th>Component</th><th>Score</th></tr></thead><tbody>{rubric.components.map(c=><tr key={c.id}><td>{c.label}</td><td><div className="rw-score"><input type="number" aria-label={c.label} min="0" max={c.max} step="1" value={values[c.id]??''} disabled={!!saved||busy||loading} onChange={e=>setScores(v=>({...v,[c.id]:e.target.value}))}/><span>/ {c.max}</span></div></td></tr>)}</tbody></table><div className="rw-total"><strong>Total score</strong><strong>{complete?total:'–'} / {max}</strong></div>{saved?<p role="status" className="rw-success">Submitted</p>:<button type="button" className="button button-primary" disabled={!complete||!actor||busy||loading} onClick={submit}>{busy?'Saving…':'Submit scores'}</button>}</>}
  </div></section>
}
