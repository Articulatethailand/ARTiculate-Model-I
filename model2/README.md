# Model 2 v8 — statistical research baseline

**Scope:** facilitator credibility, measured against the approved Model 1 rubric and independently reviewed expert reference. No application integration, UI, cloud deployment, external LLM, or automatic certification. Model 1's source code has not been provided yet; this prototype uses the previously agreed catalogue and CSV contracts. All bundled examples are synthetic. No actual ARTiculate assessment findings.

## What changed since v7

- One local command-line entry point (`research_v8.py`) for preparation, preflight, development sweeps, catalogue comparison, frozen release, candidate assignment, evaluation and research reporting.
- The CSV validation rules also apply to normalized in-memory inputs: invalid bounds, nonfinite values, booleans masquerading as numbers, invalid flags and unknown rubric/scenario are rejected. Missing row, reviewed no opportunity, pending uncertainty and awarded zero are distinct.
- Configurable scenario-specific point maxima, with base defaults and explicit overrides. A selected view preserves scenario maxima and signal definitions. All source items must have rows in every assessment, even if explicitly not applicable.
- Catalogue diff distinguishes selection metadata changes from scoring-semantic changes. Changing signal meaning, category membership, maxima or scenario inventory requires a new codebook version in a given registry; no automatic historical data migration. Human review remains necessary because the model cannot infer meaning changes not recorded in the catalogue.
- Preflight audit reports missing and pending items, role/source problems and resolved/uncertain/no-opportunity counts by scenario and signal. The release and evaluation functions remain the stricter validation gates.
- Staff research reports include candidate vs reference agreement by signal (including positive/negative agreement and binary confusion counts where applicable), scenario summaries, detailed discrepancies, practical flags, panel diagnostics, frozen regions and all three bootstrap analyses. No opportunity is reported explicitly, not interpreted as perfect agreement.
- Bootstrap release integrity checked before resampling. The original release and evaluation remain unchanged.
- Full statistical regression tests plus new edge-case and mixed-scenario tests. Prior application-adapter code and its five tests are excluded from this version to preserve the research-only scope.

## Installation and reproducible demonstration

Python 3.10+; NumPy only. From this directory:

```sh
python -m pip install -r requirements.txt
python -m unittest discover -v
python run_demo_v8.py my_fresh_demo
```

The demo creates a new local research registry and uses five synthetic experts, six videos and eight selected signals from the 12-signal placeholder catalogue; no independent calibration raters are invented. It runs the CLI in separate steps and writes the reports under `my_fresh_demo`. Supply a new output directory on each run. This demonstration is not a prediction accuracy estimate.

## Model 1 contract and configurable preparation

Two inputs have been agreed in earlier discussions: (1) JSON signal catalogue with categories, stable signal IDs, names, ranks, importance ratings and approval status; (2) CSV observations with recording_id, scenario_id, item_id, value, max_value, evidence_turns, source, uncertain, model1_run, codebook_version. The catalogue alone is insufficient: scoring maxima and scenario definitions must be supplied as a policy. Importance ranks select the rubric; they are not weights or point maxima. For comparative assessments append assessment_id, rater_id, rater_role (experienced/reference/calibration/new); independent ratings use source=facilitator, reviewed reference uses source=reviewed. Empty value means no opportunity only after resolution; uncertain=1 must be reviewed for selected items. Preserve all raw rows. Model 1 output itself is not an independent human rater.

`v4_source_policy.json` is an example full-inventory policy. Set `version`, `scenarios`, and `max_points` explicitly. Optional `scenario_max_points` is a map from scenario ID to overrides, e.g. `{"SCENARIO-B":{"SIG-001":3}}`. The full source is uncapped. `v4_demo_selection.json` specifies a selected view. Set cap, per_category_cap, minimum_per_category, mandatory, excluded and metric as needed. Importance ties are recorded; mandatory inclusion/category floors can override global rank. Default is equal normalized items within video. Use `metric: equal_categories` for equal-category RMS. Changing cap does not delete underlying observations; changing semantics needs compatible data and a new version. Currently every selected item is expected in every scenario, with explicit N/A as needed, not scenario-specific item subsets. Changing the catalogue or view invalidates the previous plan and may require new assessment/calibration evidence.

```sh
# Development stage only: no certification outcomes in selection.
python research_v8.py prepare sample_signal_catalogue.json v4_source_policy.json v4_demo_selection.json prepared.json --development v4_development_SYNTHETIC.csv --demo
python research_v8.py sweep sample_signal_catalogue.json v4_source_policy.json v4_development_SYNTHETIC.csv v4_sweep_policies.json sweep.json --demo
python research_v8.py preflight v4_certification_SYNTHETIC.csv prepared.json preflight.json --demo
# prepare without --development to configure a skeleton; diagnostics will be unavailable.
```

`prepared.json` contains the source inventory, selected view, diagnostic results and frozen analysis plan. The source and view can be saved individually from the JSON when comparing two full inventories:

```sh
python research_v8.py diff old_source.json new_source.json difference.json --demo
```

For real data, use approved catalogue and omit `--demo`. For an official release, supply the same development rows used at preparation (or omit both), a separate bank with experienced panel, exactly one reviewed reference per video, optional independent calibration profiles, and a JSON approval roster (empty list if none). A candidate CSV must contain exactly one independent new facilitator covering the same fixed bank. `run_demo_v8.py` illustrates all commands. More detailed historical mathematical definitions are in README_V4.md, README_V5.md and README_V6.md; those documents describe older implementations, not current outstanding features. Use this README for current behaviour.

## Statistical workflow

1. Development diagnostics: covariance, pairwise correlation, VIF, rank, condition and missingness for approved signal observations. Scoring-error correlation is descriptive and grouped by rater. VIF requires data and flags rather than automatically deletes signals.
2. Reference: independent expert ratings plus reviewed reference on common videos, separate from development. Absolute ICC and balanced two-way generalizability analysis diagnose expert agreement, variance and planning implications. Expert consensus is not absolute truth.
3. Primary distance: normalised multidimensional RMS, equal-video aggregation. For binary equal-weight items, MAE is the mismatch fraction and RMS its square root, expressed in percentage points. Alternative equal-category and shrinkage second-moment covariance-aware metrics are exploratory; no automatic metric selection.
4. Prediction region: one deviation per independent calibration facilitator across the same fixed bank, split conformal rank `ceil((n+1)*coverage)`. At 95% a finite nonvacuous rank needs >=19 independent calibration raters separate from the expert panel. Marginal compatibility, not a probability of competence. Other metrics and total-score diagnostic intervals are marginal, not jointly guaranteed. The implementation withholds regions when insufficient. Do not substitute a t interval or bootstrap percentile as a validated new-rater prediction boundary.
5. Small panel: exact expert-profile bootstrap through five experts; recording/cluster bootstrap and crossed panel/recording bootstrap with reproducible random draws. These are descriptive 2.5th–97.5th percentile sensitivity bands, not validated 95% prediction intervals. Reviewed reference remains unchanged. Four or five experts cannot generate new independent raters by resampling. Related videos require a block map; scenario-specific reports are descriptive and bootstrap is not automatically stratified by scenario. The bootstrap can be degenerate if variation is absent.
6. Reporting: item-level discrepancies, categories, scenarios, agreement direction, practical tolerance flags and statistical region status. A zero/wide region, no flags, or high agreement does not guarantee validity. Company-approved practical tolerances are optional in the research prototype, must be fixed before evaluation, and cannot be chosen from candidate outcomes. Decision always human review.
7. Recalibration: append independently approved new calibration profiles with unchanged plan, reference and bank; assign a candidate to a frozen release before collecting scores. Prior evaluated/assigned bank exposure is blocked in the local registry. If signals or scoring definitions change, establish a reviewed new protocol. The registry cannot detect unregistered exposure, false identifiers or dependence. For a new engine/runtime create a reviewed new protocol; retain archived engines for historical evaluation reproduction. Do not treat local hashes as signatures.

## Remaining work that requires actual data or a company decision

- Receive actual Model 1 code and approved catalogue; verify the actual output contract (not performed yet).
- Agree on explicit signal definitions, point maxima, scenario applicability, importance and cap, critical items and real practical tolerances.
- Collect development expert labels, common held-out bank, independent reference reviews and candidate profiles; use pilot plan in `PILOT_AND_VALIDATION.md` (quantities are synthetic planning proposals).
- Run real correlation/VIF, reference agreement, uncertainty, sensitivity to selection, held-out validation and calibrate. No real efficacy/coverage/fairness or certification performance has been established.
- The formal calibration uses a fixed-bank design; unrelated future banks require new calibration/limited-data operation. Balanced G-theory and complete-case covariance are restricted exploratory methods. More sophisticated unbalanced/hierarchical inference requires a defensible data design and is not preselected.

The non-data research skeleton is complete for the currently agreed method, not production-ready or guaranteed correct for future unexamined Model 1 schemas. Application development and handover are deliberately excluded.
