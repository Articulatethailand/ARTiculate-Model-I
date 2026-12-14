# ARTiculate Model 2 v0.6 — frozen reference and calibration lifecycle

**Purpose:** facilitator credibility. This is a local research prototype, not a live scoring system or an automatic certification system. Model 1 owns the signal definitions and approved points. V6 retains V5's multidimensional RMS baseline, optional alternative distances, VIF and covariance diagnostics, expert-panel agreement, practical-review rules and signal-level evidence. All bundled assessments, approvals and findings are synthetic.

## What changed

V5 recomputed the region in an evaluation run. V6 separates release, assignment and evaluation. A release freezes the approved source inventory and selected view, exact recording bank and reference-panel assessments (including one reviewed reference per video), development data, scoring geometry, primary metric, tolerances, coverage, eligible calibration profiles and software/runtime fingerprint. The release can exist with zero calibration profiles. Each calibration facilitator contributes one complete assessment profile. Historical releases are preserved. A candidate is assigned to a release before score submission; the candidate cannot influence that release. Evaluations use the archived rows and verify the region and calibration metrics against the frozen release. No automated certification or promotion. The existing V5 exploratory commands remain usable; do not use them as a substitute for operational assignment.

## Quick start

Python 3.10+; `python -m pip install -r requirements.txt`. No LLM, paid API or external database required.

```sh
python -m unittest discover -v
python demo_v6.py --output my_fresh_synthetic_demo
```

The demo creates a fresh SQLite registry, six successive releases (0, 3, 5, 9, 19, 20 calibration profiles), assigns one synthetic candidate while only three profiles are available, then evaluates that candidate after later releases exist. The assigned earlier release stays binding. A second candidate uses the later release. Both decisions remain human review. It also deliberately attempts circular promotion and retesting on the same bank, both rejected. Bundled `v6_demo_SYNTHETIC` holds example reports (not the large registry; regenerate into a fresh directory). Review `release_growth_report.json` for results. `README_V5.md` and `README_V4.md` describe prior research methods and commands.

## Proposed operational use

1. Keep the original approved full archive and choose a selected view using development-only diagnostics (V4). Establish a reviewed reference using independently scoring experienced facilitators. Do not expose the reference or calibration feedback to candidates.
2. Agree on a sampling/eligibility policy, intended calibration population, practical tolerances and planned release dates or cohort sizes **before** observing candidate results or selecting calibration thresholds. Record approvals outside this prototype. Freeze the V5 analysis plan before calibration. Use the same fixed video bank and reference for all profiles in a release.
3. Create an initial registry release from reference and optional independent calibration rows. No candidate rows allowed. The calibration roster is a JSON list with exactly `rater_id`, `approved_by`, `eligibility_basis`, `independent_unseen_assessment` (true), and `evidence_id` for each included calibrator. An empty list is accepted for a reference-only release. These are human attestations; they do not establish actual expertise or independence. One reviewer may approve multiple calibrators; self-approval is rejected. Maintain secure supporting records separately.
4. Assign each candidate to a specific release before receiving scores. The registry records assignment as potential bank exposure (conservative). Submit independent scores on all the frozen recordings, with complete compatible selected items, resolved uncertainty and the same applicability. Return individual discrepancies, competency/overall profile distances, reference-region comparison when available, and practical review flags. These are staff-only reports. The human review decision is outside this prototype.
5. Append newly eligible calibrators only as a separate approved release, according to the predetermined collection policy. Existing reference, plan, assessments and roster entries must be unchanged. At least one new rater is required. Appends advance the previous release, not an alternative historical branch. New assignments cannot select an appended superseded release, but old assignments retain it. Existing reports are not rewritten. A newly certified rater who has seen the bank cannot join that bank's calibration group; collect genuinely fresh shared recordings with a reviewed reference and independent eligibility evidence. Excluding prior exposure is conservative and necessary here, but does not by itself remove selection bias (e.g. eligibility based on passing). Treat a selected qualified group as its own reference population, not representative of all facilitators or proof of novice coverage.
6. A changed signal cap, rubric, bank, reference, analysis plan or software/runtime requires an explicitly reviewed `new_protocol`. V4 research analyses can still reuse compatible full archival data to compare caps; the V6 operational guard does not permit recycling previously exposed calibration raters on the same bank in a new protocol. New/redefined items need new observations. No need to rewrite the code. Maintain the original files and archived engine/runtime.

### CLI (illustrative filenames)

```sh
# Freeze plan using development data only (use - if none).
python pipeline_v5.py development.csv - source.json view.json frozen_plan.json --freeze-plan --review-policy practical_policy.json
# Create initial reference/calibration release; use --demo only for illustrative catalogue.
python lifecycle_v6.py registry.sqlite release development.csv bank.csv source.json view.json frozen_plan.json roster.json release.json --approval APPROVAL-001
# Copy release_id from release.json; register candidate before receiving scores.
python lifecycle_v6.py registry.sqlite assign RELEASE_ID FACILITATOR_ID assignment.json --approval ASSIGNMENT-001
# Copy assignment_id from assignment.json.
python lifecycle_v6.py registry.sqlite evaluate ASSIGNMENT_ID candidate.csv evaluation.json
# Append entire compatible reference/calibration bank and roster (not only new rows).
python lifecycle_v6.py registry.sqlite release development.csv expanded_bank.csv source.json view.json frozen_plan.json expanded_roster.json next_release.json --approval APPROVAL-002 --parent RELEASE_ID --change append_calibration
python lifecycle_v6.py registry.sqlite inspect RELEASE_ID historical_release.json
```

Review policy is optional (omit flag), but absence must be visible and must not be treated as clearance. V6 uses the V5 `max_profile_rms_pp` tolerance on equal-item RMS, irrespective of the primary metric selection; this is the explicit meaning of that legacy policy key. For other primary metrics use a separately reviewed policy extension. Candidate rows still require recording, scenario, item, maxima, source, uncertainty, codebook, assessment and rater identifiers. Roles and IDs are data-management fields, never explanatory scoring features. Stable unique identities and video IDs must be enforced upstream. A changed assessment with the same ID is rejected; keep original and use a new approved assessment ID for revised data. SQLite transactions protect against partial writes by this API. Failed validation is rolled back; reserved assignments remain. Human supervisors should track any externally exposed videos even if the system never received scores.

## Statistical stability, not only minimum sample size

For nominal coverage c and n independent comparable calibration profiles, k=ceil((n+1)c). The rank threshold is the kth ordered distance; if k>n, a finite informative threshold is withheld. Thus n=19 is a minimum for 95%, not a sufficient recommendation. At n=19 removing one calibrator makes the region unavailable. V6 reports the range of radii under removal of one whole calibration facilitator; this is sensitivity, not a confidence interval. A newly added profile can widen or narrow a threshold (order-statistic ranks change); do not select a release based on who passes.

For planning only, under independent identically distributed **continuous** profile distances with a fixed reference and rule, the true coverage F(q_k) of a realized threshold has a Beta(k,n+1-k) distribution. V6 computes P(F(q_k)>=p)=P(Binomial(n,p)<=k-1), and the lower one-sided 95% coverage bound by numerical inversion. For n=19, k=19, the mean coverage is .95 but the lower bound is about .854. This is about uncertainty in the coverage of a released threshold, not a candidate's competence or the confidence interval for their score. Binary ties, shared training, selective inclusion, drift, repeated testing, and data-dependent release timing may change the assumptions. Do not interpret the planning diagnostic as a real-world guarantee. The conformal guarantee is marginal over comparable exchangeable profiles, not conditional on the observed calibration sample or for any particular new facilitator. More independent profiles reduce sampling uncertainty in general, not necessarily monotonically for discrete rank choices. More videos help profile precision but do not multiply the number of independent raters.

Reference: Angelopoulos & Bates, *A Gentle Introduction to Conformal Prediction and Distribution-Free Uncertainty Quantification*, https://arxiv.org/abs/2107.07511 ; Marques F. (2025), *Universal distribution of the empirical coverage in split conformal prediction*, https://doi.org/10.1016/j.spl.2024.110350 .

## What is still missing

Actual approved signals, real data, sample design and approved thresholds; external assessment and independent adjudication; real coverage and reliability validation; a method to handle unbalanced panels or a different bank protocol if the fixed-bank design is impractical. We do not assume more raters will repair an invalid rubric, biased expert standard, common scoring mistakes, leakage, or changed target population. No automatic role promotion, certification or production database integration. Release/assignment checks only cover registered history; they cannot detect mislabeled people/videos, undisclosed exposure or score access outside the app. The local SQLite registry is an append-only *API convention*, not tamper-proof storage, a security boundary or an authenticated audit log. Hashes and runtime checks are reproducibility safeguards, not signatures or proof of approval/chronology. Runtime fingerprint checks may require restoring archived versions; they do not capture all hardware/library dependencies. Real deployments need authentication, access policies, private assessment storage, controlled promotion, database backups, versioned migration, revocation/correction and audit governance; the current schema stores full row snapshots and may need normalized database tables for scale. Do not distribute reports with expert labels/evidence to future candidates. The synthetic demonstration uses fixed bank scores only, not actual facilitator data. No new ML method is needed for V6.
