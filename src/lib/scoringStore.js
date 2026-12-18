import { supabase } from './supabaseClient.js'
import { MODEL2_BATCH_LIMIT,assessmentTypeForRole,normalizeRubric,validateScores,totalScore,planUsage } from './rubricScoring.js'
import { PREVIEW_SCORING_KEY as key } from './previewDemoData.js'
import { previewReview } from './reviewDecisions.js'
import { fetchAllRows } from './fetchAllRows.js'
import { legacySignalNameForGenerated } from './signalRubric.js'
function read(){return JSON.parse(localStorage.getItem(key)||'{"rubrics":[],"assessments":[],"usage":[]}')}
function write(v){localStorage.setItem(key,JSON.stringify(v))}
function unwrap({data,error}){if(error)throw new Error(error.message);return data}
export async function getRubrics(preview){return preview?read().rubrics:fetchAllRows(()=>supabase.from('scoring_rubrics').select('*').order('name').order('version').order('id'))}
export async function importRubric(preview,input){
  const rubric=normalizeRubric(input)
  if(!preview)return unwrap(await supabase.rpc('import_scoring_rubric',{p_rubric:rubric}))
  const db=read(), existing=db.rubrics.find(r=>r.name===rubric.name&&r.version===rubric.version)
  if(existing){if(JSON.stringify(existing.components)!==JSON.stringify(rubric.components))throw new Error('This rubric version already exists with different components');return existing.id}
  const id=crypto.randomUUID();db.rubrics.push({...rubric,id});write(db);return id
}
// Shared signal rubrics use a researcher-only RPC; preview stays in local storage.
export async function publishSignalRubric(preview,input,{client=supabase}={}){
  const rubric=normalizeRubric(input)
  if(preview){
    const legacyName=legacySignalNameForGenerated(rubric)
    const legacy=legacyName&&read().rubrics.find(r=>r.name===legacyName&&r.version===rubric.version)
    if(legacy){if(JSON.stringify(normalizeRubric(legacy).components)!==JSON.stringify(rubric.components))throw new Error('This rubric version already exists with different components');return legacy.id}
    return importRubric(true,rubric)
  }
  if(!client)throw new Error('Supabase is not configured. The selection is saved locally; retry after signing in.')
  return unwrap(await client.rpc('publish_signal_rubric',{p_rubric:rubric}))
}
export async function getOwnScores(preview,recordingId,facilitatorId){
  if(preview)return read().assessments.filter(r=>r.recording_id===recordingId&&r.facilitator_id===facilitatorId)
  return fetchAllRows(()=>supabase.from('rubric_assessments').select('*').eq('recording_id',recordingId).eq('facilitator_id',facilitatorId).order('id'))
}
export async function submitScores(preview,recordingId,facilitatorId,rubric,raw,facilitatorRole){
  const scores=validateScores(rubric,raw)
  if(!preview)return unwrap(await supabase.rpc('submit_rubric_assessment',{p_recording:recordingId,p_rubric:rubric.id,p_scores:scores}))
  const db=read();if(db.assessments.some(r=>r.recording_id===recordingId&&r.facilitator_id===facilitatorId&&r.rubric_id===rubric.id))throw new Error('Scores already submitted for this video and rubric')
  const id=crypto.randomUUID(), totals=totalScore(rubric,scores);db.assessments.push({id,recording_id:recordingId,facilitator_id:facilitatorId,rubric_id:rubric.id,scores,total_score:totals.total,max_score:totals.max,assessment_type:assessmentTypeForRole(facilitatorRole),type_source:'preview_role',created_at:new Date().toISOString()});write(db);return id
}
// Display names for the facilitators and reviewers on screen, 100 IDs per request.
// Names are only for display, so a failed lookup leaves the IDs showing.
async function getPeopleNames(ids){
  const unique=[...new Set(ids.filter(Boolean))],names={}
  try{
    for(let offset=0;offset<unique.length;offset+=100){
      const part=unique.slice(offset,offset+100)
      for(const p of await fetchAllRows(()=>supabase.from('profiles').select('id,display_name,email').in('id',part).order('id')))if(p.display_name||p.email)names[p.id]=p.display_name||p.email
    }
  }catch{return {}}
  return names
}
export async function getVideoAssessments(preview,recordingId){
  if(preview){const db=read();return {rows:db.assessments.filter(r=>r.recording_id===recordingId),rubrics:db.rubrics,usage:db.usage,reviews:db.reviews||[],people:{}}}
  const rows=await fetchAllRows(()=>supabase.from('rubric_assessments').select('*').eq('recording_id',recordingId).order('created_at').order('id'))
  // Keep UUID filters short enough for API/proxy URL limits, and page each group.
  const usage=[]
  for(let offset=0;offset<rows.length;offset+=100){
    const ids=rows.slice(offset,offset+100).map(r=>r.id)
    usage.push(...await fetchAllRows(()=>supabase.from('model2_usage').select('*').in('assessment_id',ids).order('assessment_id')))
  }
  const reviews=[]
  for(let offset=0;offset<rows.length;offset+=100){
    const ids=rows.slice(offset,offset+100).map(r=>r.id)
    reviews.push(...await fetchAllRows(()=>supabase.from('model2_review_decisions').select('*').in('assessment_id',ids).order('reviewed_at',{ascending:false}).order('id',{ascending:false})))
  }
  const people=await getPeopleNames([...rows.map(r=>r.facilitator_id),...reviews.map(r=>r.reviewed_by)])
  return {rows,rubrics:await getRubrics(false),usage,reviews,people}
}
export async function markUsage(preview,ids,kind){
  if(ids.length>MODEL2_BATCH_LIMIT)throw new Error(`Select at most ${MODEL2_BATCH_LIMIT} assessments per action`)
  if(!preview)return unwrap(await supabase.rpc('record_model2_usage',{p_ids:ids,p_kind:kind}))
  const db=read();const entries=planUsage(db.assessments,db.usage,ids,kind);db.usage.push(...entries);write(db);return entries.length
}

export async function saveReview(preview,usage,decision,expected){
  if(!preview)return unwrap(await supabase.rpc('record_model2_review',{
    p_assessment:usage.assessment_id,p_version:usage.created_at,p_decision:decision,p_expected:expected||null
  }))
  write(previewReview(read(),usage,decision,expected,crypto.randomUUID(),new Date().toISOString()))
  return 1
}
