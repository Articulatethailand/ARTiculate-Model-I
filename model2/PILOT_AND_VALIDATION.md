# Pilot and validation protocol (proposed; company approval required)

Goal: estimate how reliably a facilitator applies an approved rubric, not automate real-time scoring. Four or five experienced facilitators can support initial development and reference adjudication. They are not independent calibrators against a reference they helped create.

## Suggested initial design

1. Freeze Model 1 definitions, IDs, maximum points, permitted N/A rules, negative/critical behaviours, evidence requirements and codebook version. Preserve all source observations. Select the cap and metric on development data only, retaining mandatory items and checking coverage; use correlation/VIF as diagnostic, not automatic deletion.
2. Development pilot: as a pragmatic starting point, select 8–12 distinct recordings spanning different communication quality, scenarios, and opportunities. All 4–5 experienced facilitators independently score the same recordings, without seeing others' ratings, model output or consensus. Record individual assessment IDs, speaker evidence and uncertainties. Related recordings (same participant/session) share a cluster ID. Retain original ratings. Discovery annotations are separate and must not be used as independent validation evidence. Check item prevalence and positive/negative agreement; adjudicate with reasons, without overwriting original ratings. Record missing opportunities separately from absence and unresolved cases. Evaluate expert reliability and bootstrap sensitivity; resolve ambiguous rubric definitions. Actual development size may need expansion for VIF, especially when p is large or complete cases scarce.
3. After reviewing the pilot, agree on tolerances (overall mismatch or RMS, direction of bias, critical items, required exposure). Decide metric and rubric version before testing candidates. Define what triggers human review, not automatic pass/fail. A broad prediction region is not permission to accept large disagreement. For binary equal-item scoring, a 15% error rate corresponds to RMS 38.73 pp, not 15 pp.
4. Separate certification bank: initially plan 12–16 diverse unseen recordings per candidate as a planning range, not a validated minimum. Use scenario coverage and sufficient genuine opportunities for each required signal; include both positive and negative instances and avoid repeated participant leakage. Have experts independently score each recording before adjudicating a reviewed reference. Freeze the bank and reference. Candidates score independently once; record exposure. Multiple candidates can use the same secure bank as long as it stays unseen and answers are protected. Build a reserve fresh bank for retests and future cohorts. Record timing/workload (certification is an offline assessor-validation exercise, not a change to live participant scoring).
5. With the initial expert panel, use observed deviations, signal agreement, expert disagreement, bootstrap bands and agreed practical rules to support a human decision. Report no formal 95% region if independent calibration is insufficient. Do not resample to fabricate calibration raters. Where signal applicability or evidence is disputed, stop and resolve rather than silently count as zero.
6. Independent calibration expansion: approved credible facilitators assess a compatible, unseen fixed bank without influencing its reference or tuning. Use fresh assessments from previously certified staff only after independent eligibility review. Freeze a new calibration release before assigning any candidate. N=19 independent calibration profiles is the mathematical minimum for a finite 95% split conformal radius, conditional on exchangeability and fixed protocol, not a recommended sample size. Retain historical releases. A fresh bank needs its own compatible calibration unless a separately validated generalisation design is implemented.
7. Real validation: prospective holdout candidates and new recording banks, independent external/expert judgement, estimate agreement, disagreement patterns, stability across scenarios and calibration coverage with uncertainty. Determine acceptable operating characteristics, including risk of overlooking critical errors. Assess whether cases are representative and whether prior certification creates selection bias. Monitor drift across cohorts and rubric versions. Do not report synthetic results as validation.

## Required data to request

- Approved signal catalogue and scoring codebook, including each criterion's applicability and evidence rules; mandatory/critical flags and rubric version.
- Recording IDs, scenario IDs, participant/session cluster pseudonyms, eligibility for development/calibration/certification, evidence access permissions. Video files remain in approved company storage; not needed in Model 2 database itself.
- Independent expert and candidate item-level scores; reviewed reference rows and reviewer rationale; rater/assessment IDs, role, date, source and uncertainty. Preserve raw rows across the complete source inventory; a capped view is not a replacement for the raw dataset.
- Human sign-offs for releases, calibration eligibility, acceptable discrepancies, exposure rules, and final certification decisions.

## Evaluation checklist

| Check | Pilot output | Decision owner |
|---|---|---|
| Expert consistency | Item-level agreement, ICC/G-theory, adjudication notes | ARTiculate |
| Redundancy | Behaviour and error correlations, VIF, missingness | Model 1 / Model 2 team |
| Reference sensitivity | Exact panel resampling, leave-one-expert-out | Model 2 team |
| Video count | Recording bootstrap, scenario coverage, observed workload; update planning simulation using empirical assumptions | Model 2 team + ARTiculate |
| Candidate assessment | RMS, bias, item/category deviations, critical flags | ARTiculate |
| Region calibration | Separate independent profiles and stability checks | Model 2 team |
| Final outcome | Human decision and documented reasons | ARTiculate |

No numeric cut-off or final number of videos is approved. A pilot 12–16 video bank may be too burdensome or too small depending on scenario duration, within-video correlation and rare behaviours; use pilot data to revise prospectively.
