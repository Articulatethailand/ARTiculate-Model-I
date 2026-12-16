import test from 'node:test'
import assert from 'node:assert/strict'
import {MODEL2_BATCH_LIMIT,assessmentType,assessmentTypeForRole,normalizeRubric,validateScores,totalScore,compareAssessment,planUsage} from '../src/lib/rubricScoring.js'
const rubric=normalizeRubric({name:'Example',version:'1',components:[{id:'a',label:'A',max:5},{id:'b',label:'B',max:10}]})
const row=(id,facilitator_id,scores,recording_id='v',rubric_id='r')=>({id,facilitator_id,scores,recording_id,rubric_id,assessment_type:facilitator_id.startsWith('expert')?'expert':'new'})
const a=row('1','expert1',{a:4,b:8}),b=row('2','expert2',{a:4,b:6}),c=row('3','new',{a:4,b:8}),d=row('4','expert3',{a:5,b:10}),rows=[a,b,c,d]
test('rubric validation rejects duplicate IDs and invalid maxima',()=>{assert.throws(()=>normalizeRubric({...rubric,components:[rubric.components[0],rubric.components[0]]}));assert.throws(()=>normalizeRubric({...rubric,components:[{id:'x',label:'X',max:0}]}))})
test('all components must have valid scores including zero',()=>{assert.deepEqual(validateScores(rubric,{a:'0',b:'10'}),{a:0,b:10});for(const s of [{a:4},{a:6,b:8},{a:4,b:''},{a:4,b:8.5},{a:4,b:8,c:1},{a:' ',b:8}])assert.throws(()=>validateScores(rubric,s))})
test('total respects component maxima',()=>assert.deepEqual(totalScore(rubric,{a:4,b:8}),{total:12,max:15,percent:80}))
test('component agreement measures exact pairwise matches, not credibility',()=>{const r=compareAssessment(c,[a,b],rubric);assert.equal(r.score,80);assert.equal(r.agreement,75);assert.equal(r.components[1].reference,7);assert.equal(r.status,'Pending validation');assert.ok(Math.abs(r.expertPercent-73.333333333)<1e-6)})
test('same facilitator, mixed video/rubric and duplicate expert rejected',()=>{for(const experts of [[a,c],[a,a],[a,row('5','e2',{a:4,b:8},'other')],[a,row('6','e2',{a:4,b:8},'v','different')],[a]])assert.throws(()=>compareAssessment(c,experts,rubric))})
test('assessment types follow saved role and cannot be manually reassigned',()=>{
  assert.equal(assessmentTypeForRole('expert_facilitator'),'expert')
  assert.equal(assessmentTypeForRole('new_facilitator'),'new')
  assert.equal(assessmentTypeForRole('researcher'),'researcher')
  assert.equal(assessmentType({}), 'unknown')
  assert.equal(assessmentType({}, {kind:'benchmark'}), 'expert')
  assert.throws(()=>planUsage(rows,[],['3'],'benchmark'),/Only expert/)
  assert.throws(()=>planUsage(rows,[],['1'],'evaluation'),/Only new/)
  assert.throws(()=>planUsage([{...a,assessment_type:'unknown'}],[],['1'],'benchmark'),/Only expert/)
})
test('cannot add assessment twice or use training assessment for testing',()=>{const u=planUsage(rows,[],['1','2'],'benchmark');assert.throws(()=>planUsage(rows,u,['1'],'benchmark'));assert.throws(()=>planUsage(rows,u,['1'],'evaluation'));assert.throws(()=>planUsage(rows,[],['1','1'],'benchmark'))})
test('batch evaluation requires two expert assessments',()=>{assert.throws(()=>planUsage(rows,[] ,['3'],'evaluation'));const u=planUsage(rows,[],['1'],'benchmark');assert.throws(()=>planUsage(rows,u,['3'],'evaluation'))})
test('evaluation snapshot does not change when more experts added',()=>{const u=planUsage(rows,[],['1','2'],'benchmark');const e=planUsage(rows,u,['3'],'evaluation');assert.deepEqual(e[0].expert_ids,['1','2']);const later=planUsage(rows,[...u,...e],['4'],'benchmark');assert.equal(later.length,1);assert.deepEqual(e[0].expert_ids,['1','2']);assert.throws(()=>planUsage(rows,[...u,...e],['3'],'benchmark'))})
test('cannot mix rubric or recording in batch',()=>assert.throws(()=>planUsage([...rows,row('5','e5',{a:4,b:8},'v2')],[],['1','5'],'benchmark')))
test('preview accepts the database batch limit and rejects one more without partial usage',()=>{
  const many=Array.from({length:MODEL2_BATCH_LIMIT+1},(_,i)=>row(`a-${i}`,`expert-${i}`,{a:4,b:8}))
  assert.equal(planUsage(many,[],many.slice(0,MODEL2_BATCH_LIMIT).map(r=>r.id),'benchmark').length,MODEL2_BATCH_LIMIT)
  assert.throws(()=>planUsage(many,[],many.map(r=>r.id),'benchmark'),/at most 200/)
})
