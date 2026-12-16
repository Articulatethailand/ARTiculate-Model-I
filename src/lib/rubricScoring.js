// Pure scoring functions shared by the preview and database-backed interface.
// Matches record_model2_usage's atomic batch limit.
export const MODEL2_BATCH_LIMIT = 200
export function assessmentTypeForRole(role) {
  return role === 'expert_facilitator' ? 'expert' : role === 'new_facilitator' ? 'new' : role === 'researcher' ? 'researcher' : 'unknown'
}
export function assessmentType(assessment, usage) {
  // Older already-used assessments keep the classification recorded in their ledger.
  if (usage?.kind === 'benchmark') return 'expert'
  if (usage?.kind === 'evaluation') return 'new'
  return ['expert', 'new', 'researcher'].includes(assessment?.assessment_type) ? assessment.assessment_type : 'unknown'
}
export function normalizeRubric(input) {
  const name = String(input?.name ?? '').trim(), version = String(input?.version ?? '').trim()
  if (!name || !version || name.length > 200 || version.length > 80 || !Array.isArray(input.components) || !input.components.length || input.components.length > 200) throw new Error('A rubric needs a name, version and 1–200 components')
  const components = input.components.map(c => {
    const id = String(c.id ?? '').trim(), label = String(c.label ?? '').trim(), max = Number(c.max)
    if (!id || id.length > 100 || !label || label.length > 500 || !Number.isInteger(max) || max < 1 || max > 1000) throw new Error('Each component needs an ID, label and positive integer maximum')
    const category = c.category == null ? '' : String(c.category).trim()
    if (category.length > 200) throw new Error('Component categories must be 200 characters or fewer')
    return { id, label, max, ...(category ? { category } : {}) }
  })
  if (new Set(components.map(c => c.id)).size !== components.length) throw new Error('Component IDs must be unique')
  return {name, version, components}
}
export function validateScores(rubric, scores) {
  if (!scores || Object.keys(scores).length !== rubric.components.length) throw new Error('Score every component')
  return Object.fromEntries(rubric.components.map(c => {
    const raw = Object.hasOwn(scores,c.id)?scores[c.id]:undefined, n = Number(raw)
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim()==='' || raw == null || typeof raw === 'boolean' || !Number.isInteger(n) || n < 0 || n > c.max) throw new Error(`Enter a whole number from 0 to ${c.max} for ${c.label}`)
    return [c.id,n]
  }))
}
export function totalScore(rubric, scores) {
  const validated = validateScores(rubric,scores)
  const max = rubric.components.reduce((s,c)=>s+c.max,0)
  const total = Object.values(validated).reduce((s,n)=>s+n,0)
  return {total,max,percent:100*total/max}
}
export function sameGroup(a,b) { return a.recording_id === b.recording_id && a.rubric_id === b.rubric_id }
export function compareAssessment(candidate, experts, rubric) {
  if (experts.length < 2) throw new Error('Add at least two independent expert assessments for this video and rubric')
  if (new Set(experts.map(e=>e.facilitator_id)).size !== experts.length || experts.some(e=>!sameGroup(candidate,e)||e.facilitator_id===candidate.facilitator_id)) throw new Error('Reference assessments must be independent and use the same recording and rubric')
  const given=validateScores(rubric,candidate.scores), refs=experts.map(e=>validateScores(rubric,e.scores))
  const components=rubric.components.map(c=>{
    const values=refs.map(r=>r[c.id]), mean=values.reduce((a,b)=>a+b,0)/values.length
    return {...c,given:given[c.id],reference:mean,agreement:100*values.filter(v=>v===given[c.id]).length/values.length, deviation:100*(given[c.id]-mean)/c.max}
  })
  const expertPercent=refs.reduce((a,r)=>a+totalScore(rubric,r).percent,0)/refs.length
  return {score:totalScore(rubric,given).percent,expertPercent,agreement:components.reduce((a,c)=>a+c.agreement,0)/components.length,rms:Math.sqrt(components.reduce((a,c)=>a+c.deviation**2,0)/components.length),components,expertCount:experts.length,status:'Pending validation'}
}
// The immutable usage ledger prevents re-adding a rating or using it as its own reference.
export function planUsage(rows, usage, ids, kind) {
  if (ids.length > MODEL2_BATCH_LIMIT) throw new Error(`Select at most ${MODEL2_BATCH_LIMIT} assessments per action`)
  if (!['benchmark','evaluation'].includes(kind)||!ids.length||new Set(ids).size!==ids.length) throw new Error('Select unique assessments')
  const selected=ids.map(id=>rows.find(r=>r.id===id))
  if (selected.some(r=>!r)||selected.some(r=>!sameGroup(r,selected[0]))) throw new Error('Select assessments for one video and rubric version')
  if (selected.some(r=>usage.some(u=>u.assessment_id===r.id))) throw new Error('An assessment has already been used')
  if (selected.some(r=>assessmentType(r)!==(kind==='benchmark'?'expert':'new'))) throw new Error(kind==='benchmark'?'Only expert assessments can be added to the benchmark':'Only new facilitator assessments can be evaluated')
  return selected.map(r=>{
    const refs=kind==='evaluation'?rows.filter(e=>sameGroup(e,r)&&usage.some(u=>u.assessment_id===e.id&&u.kind==='benchmark')):[]
    if (kind==='evaluation'&&(refs.length<2||refs.some(e=>e.facilitator_id===r.facilitator_id)||new Set(refs.map(e=>e.facilitator_id)).size!==refs.length)) throw new Error('Two independent experts are required before evaluation')
    return {assessment_id:r.id,kind,expert_ids:refs.map(e=>e.id).sort(),created_at:new Date().toISOString()}
  })
}
