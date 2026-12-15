// Presentation only: V10 reports use equal-item scores, averaged equally across recordings.
// No new statistical thresholds or certification decisions are introduced.
export function summarizeResult(report) {
  const rows = report?.signal_discrepancies || []
  const groups = new Map()
  for (const row of rows) {
    if (![row.awarded, row.reference, row.max_value].every(Number.isFinite) || row.max_value <= 0 || row.awarded < 0 || row.reference < 0 || row.awarded > row.max_value || row.reference > row.max_value || typeof row.matches_reference !== 'boolean') return null
    if (!groups.has(row.recording_id)) groups.set(row.recording_id, [])
    groups.get(row.recording_id).push(row)
  }
  if (!groups.size || groups.size !== report.summary?.n_recordings) return null
  const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length
  const recordings = [...groups].map(([id, items])=>({id, score:100*mean(items.map(i=>i.awarded/i.max_value)), reference:100*mean(items.map(i=>i.reference/i.max_value)), agreement:100*mean(items.map(i=>Number(i.matches_reference))), matched:items.filter(i=>i.matches_reference).length, count:items.length}))
  const score = mean(recordings.map(r=>r.score)), reference=mean(recordings.map(r=>r.reference)), agreement=mean(recordings.map(r=>r.agreement))
  // Fail closed if a future report uses a different aggregation or incomplete rows.
  if (!Number.isFinite(report.summary.mean_total_signed_deviation_pp) || !Number.isFinite(report.summary.mean_reviewed_reference_agreement_percent) || Math.abs(score-reference-report.summary.mean_total_signed_deviation_pp)>1e-7 || Math.abs(agreement-report.summary.mean_reviewed_reference_agreement_percent)>1e-7) return null
  const region=report.primary_comparison?.within_region, policy=report.practical_review?.status
  const flagged=policy==='review_flags_present' || (report.practical_review?.flags?.length || 0)>0
  let status='Evidence limited', reason='Calibration or review criteria incomplete', tone='neutral'
  if (flagged || region===false) {status='Review needed';reason=flagged?'Scoring differences require review':'Outside reference range';tone='review'}
  else if (region===true && policy==='no_configured_flags_triggered') {status='Within reference range';reason='No review flags';tone='aligned'}
  else if (region===true) {status='Review criteria pending';reason='Within range; review criteria not set'}
  else if (policy==='no_configured_flags_triggered') {status='Calibration pending';reason='Reference range unavailable'}
  return {score,reference,agreement,matched:rows.filter(i=>i.matches_reference).length,count:rows.length,recordings,status,reason,tone,nExperts:report.bootstrap?.n_experts??null,nCalibration:report.primary_region?.n_calibration_profiles??null,coverage:region===true||region===false?report.primary_region?.coverage??null:null}
}
