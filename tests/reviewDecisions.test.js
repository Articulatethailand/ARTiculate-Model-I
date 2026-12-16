import test from 'node:test'
import assert from 'node:assert/strict'
import { currentReview, previewReview, reviewLabel } from '../src/lib/reviewDecisions.js'
const usage={assessment_id:'a',kind:'evaluation',created_at:'2026-01-01T00:00:00Z'}
test('researcher decisions are versioned and preserve earlier decisions',()=>{
  const db={usage:[usage]}
  const first=previewReview(db,usage,'credible',null,'r1','2026-01-02T00:00:00Z')
  assert.equal(currentReview(first.reviews,usage).decision,'credible')
  assert.throws(()=>previewReview(first,usage,'not_credible',null,'r2','later'),/changed/)
  const second=previewReview(first,usage,'not_credible','r1','r2','2026-01-03T00:00:00Z')
  assert.equal(second.reviews.length,2)
  assert.equal(currentReview(second.reviews,{...usage,created_at:'new'}),null)
  assert.equal(reviewLabel(null),'Pending review')
  assert.throws(()=>previewReview(second,{...usage,created_at:'new'},'credible','r2','r3','now'),/changed/)
})
