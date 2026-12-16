export const REVIEW_OPTIONS = [['pending','Pending review'],['credible','Credible'],['not_credible','Not credible']]
export const reviewLabel = value => REVIEW_OPTIONS.find(([id])=>id===value)?.[1] || 'Pending review'
export function currentReview(reviews, usage) {
  if (usage?.kind !== 'evaluation') return null
  return (reviews || []).find(r => r.assessment_id === usage.assessment_id &&
    r.evaluation_created_at === usage.created_at) || null
}
export function previewReview(db, usage, decision, expected, id, now) {
  if (!REVIEW_OPTIONS.some(([v])=>v===decision)) throw new Error('Invalid decision')
  const current = db.usage.find(u=>u.assessment_id===usage.assessment_id)
  if (!current || current.kind!=='evaluation' || current.created_at!==usage.created_at)
    throw new Error('Evaluation changed. Refresh assessments')
  const latest=currentReview(db.reviews,current)
  if ((latest?.id || null)!==(expected || null)) throw new Error('Decision changed. Refresh assessments')
  if ((latest?.decision || 'pending')===decision) return db
  return {...db,reviews:[{id,assessment_id:usage.assessment_id,evaluation_created_at:usage.created_at,
    decision,reviewed_by:'preview-researcher',reviewed_at:now},...(db.reviews||[])]}
}
