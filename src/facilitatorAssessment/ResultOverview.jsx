import React from 'react'
import { summarizeResult } from './resultSummary.js'
const percent = v => Number.isFinite(v) ? `${v.toFixed(1)}%` : 'Unavailable'
export default function ResultOverview({report, sample}) {
 const s=summarizeResult(report)
 if(!s) return <p className="m2-notice" role="status">Score summary unavailable</p>
 return <div className="m2-result">
   <div className="m2-result-header"><div><h3>{sample?'Sample facilitator':report.rater_id}</h3><span>{s.recordings.length} recordings · {s.count} applicable ratings</span></div>{sample&&<span className="m2-tag">Sample data</span>}</div>
   <div className="m2-scoreboard">
     <div><span>Average score given</span><strong>{percent(s.score)}</strong><small>Benchmark {percent(s.reference)}</small></div>
     <div><span>Benchmark agreement</span><strong>{percent(s.agreement)}</strong><small>Average across recordings</small><small>{s.matched} of {s.count} ratings matched overall</small></div>
     <div><span>Credibility status</span><strong className={'m2-status '+s.tone}>{s.status}</strong><small>{s.reason}</small></div>
   </div>
   <dl className="m2-evidence"><div><dt>Expert panel</dt><dd>{s.nExperts??'Unavailable'}</dd></div><div><dt>Calibration facilitators</dt><dd>{s.nCalibration??'Unavailable'}</dd></div><div><dt>Reference coverage</dt><dd>{s.coverage===null?'Unavailable':percent(s.coverage*100)}</dd></div><div><dt>Certification</dt><dd>Human review required</dd></div></dl>
   <details><summary>Scores by recording</summary><div className="m2-scroll"><table><thead><tr><th>Recording</th><th>Average score given</th><th>Benchmark</th><th>Agreement</th></tr></thead><tbody>{s.recordings.map(r=><tr key={r.id}><td>{r.id}</td><td>{percent(r.score)}</td><td>{percent(r.reference)}</td><td>{percent(r.agreement)}</td></tr>)}</tbody></table></div></details>
 </div>
}
