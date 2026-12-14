# Model 2 v0.4 — catalogue-independent facilitator reliability

**Prototype only. All bundled signal definitions/importance ratings are illustrative; all ratings and results are synthetic. No validated company conclusions or automatic certification.**

## What changed from v0.3

- Preserve the complete, long-format assessment archive before any cap. Compile a full source manifest from the Model 1 catalogue and approved point maxima. Compile separate scoring views (cap, category floor/cap, mandatory/excluded signals, distance metric). A view never rewrites the source codebook version or data.
- Audit development data by scenario: one reviewed vector per recording, pairwise Pearson (phi when both are binary), Spearman, covariance and pair counts; complete-case joint covariance, rank, standardized condition number and VIF. Detect constants, insufficient rows and exact dependencies. Diagnostics do not delete or reweight signals automatically.
- Separately audit signed expert-minus-reference scoring errors, both pooled and averaged per rater. Repeated observations are dependent; VIF is disabled for these descriptive error views. Signed error correlation is not proof of redundant behaviours.
- Development-only policy sweep; recalculate diagnostics whenever selected signals change. Lock the selection and distance metric before calibration/evaluation. Demo certification sweep is only a synthetic engineering stress test, not a policy selection procedure.
- Equal-item RMS and optional equal-category RMS: both average squared normalized item discrepancies per video, the latter first gives equal weight to each applicable category. Then RMS across videos. The ordinary point score remains equal-item normalized for both; the distance metric does not change the rubric point calculation.
- Recompute the conformal radius for each frozen view and metric, never reuse an earlier radius. Track manifest, source data, and calibration/reference input hashes. Preserve signal and category reports.

## Install and run

Python 3.10+ and NumPy. No AI service or API credentials. From this folder:

```sh
python -m pip install -r requirements.txt
python make_v4_demo.py
python -m unittest discover -v
```

Example end-to-end command line workflow using bundled fixtures:

```sh
python pipeline_v4.py compile-source sample_signal_catalogue.json v4_source_policy.json v4_source_manifest.json --demo
python pipeline_v4.py diagnose v4_development_SYNTHETIC.csv v4_source_manifest.json v4_diagnostics_SYNTHETIC.json --demo
python pipeline_v4.py sweep v4_development_SYNTHETIC.csv sample_signal_catalogue.json v4_source_manifest.json v4_sweep_policies.json v4_development_sweep_SYNTHETIC.json --demo
python pipeline_v4.py select sample_signal_catalogue.json v4_source_manifest.json v4_demo_selection.json v4_demo_view.json --demo
python pipeline_v4.py compare v4_certification_SYNTHETIC.csv v4_source_manifest.json v4_demo_view.json v4_demo_report_SYNTHETIC.json --development v4_development_SYNTHETIC.csv --exports v4_exports_SYNTHETIC --demo
```

Use `diagnose ... --view v4_demo_view.json` to inspect a single selected view. `--coverage` controls nominal marginal conformal coverage (default .95). `--development` checks recording IDs, assessment IDs, and held-out calibration/new rater IDs against development data; it cannot verify actual independence or prevent someone from inspecting held-out data. Keep split provenance and control access outside this script. Without this option the report states that the split ID check was not performed.

## Data contract

Catalogue JSON from Model 1: category IDs, signal IDs, definitions, ranks and importance ratings. The provided sample is explicitly not approved. Supply actual reviewed catalogue and approved maxima through the source policy, removing `--demo` only after approval. Importance is for selection, **not** a scoring weight. Do not use illustrative fixtures in production.

CSV (one row per recording/item/assessment): `recording_id,scenario_id,item_id,value,max_value,evidence_turns,source,uncertain,model1_run,codebook_version,assessment_id,rater_id,rater_role`. Empty value means confirmed no opportunity only when not uncertain. Explicit zero means opportunity existed but criterion was not met. Missing row is an error. The current implementation requires full source inventory per assessment, even for excluded items. Pending selected rows block comparison. Pending excluded rows remain in the archive. Independent expert/new/calibration rows use `source=facilitator`; reviewed references use `source=reviewed`. IDs are metadata, not model features.

Development CSV requires exactly one reviewed reference per recording, optional distinct experienced ratings. Certification CSV requires at least two experienced panel raters and every calibration/new rater scoring the same fixed set of videos. Optional reviewed consensus per video, or expert mean if no consensus anywhere. Reference panel must be the same across videos; reference mode consistent. All raters must agree on applicable item set before numeric comparison. Unresolved applicability disagreements require review, not imputation.

Source policy includes `version`, `scenarios`, `max_points` mapping all IDs to approved positive integer maxima, `cap: null`, `minimum_per_category`. View selection supports `cap`, `per_category_cap`, `minimum_per_category`, `mandatory`, `excluded`, `metric` (`equal_items` or `equal_categories`). A selection-only change can reuse the full raw archive; new/changed signal definitions, scoring maxima or scenario applicability rules require a new source version and compatible new or re-reviewed observations. Do not silently relabel historical data. The compiler currently expects the same selected item inventory and maxima across scenarios; explicit N/A is supported. Scenario-specific maxima/inventories need a subsequent extension.

## Statistics and cautions

VIF uses auxiliary regressions with an intercept (centered standardized columns), `1/(1-R²)`. It does not use importance ratings and no outcome regression is needed. A VIF is not a signal validity metric. Correlation of binary criteria can be meaningful rather than redundant; constant/rare signals may be critical. No automatic pruning, no p-values, no causal interpretations. Pairwise correlation/covariance use only joint observed values and report pair counts; joint covariance and VIF use complete cases, which can introduce selection bias and shrink when opportunities are rare. VIF is withheld for n <= p; n < 5p is flagged as an illustrative low-sample screen, not a validated universal rule. Infinite VIF uses null + `perfect_linear_dependence`; condition number is null if rank deficient. The baseline distance does not invert covariance; Mahalanobis/PCA not implemented. They may suppress important differences, especially with few expert ratings.

Conformal calibration uses one distance per independent comparable calibration rater profile on the fixed videos, with a fixed expert reference. k = ceil((n+1)*coverage). If k>n the radius is withheld. Distinct IDs do not prove independence/exchangeability. At 95% a minimum of 19 independent calibration profiles is needed for a nonvacuous region; that is not a recommended sample size. Scope is fixed-video marginal coverage across comparable raters, not arbitrary future recordings, not simultaneous guarantees across alternative caps or metrics and not a certification pass threshold. Expert-panel leave-one-out results are descriptive only. Final decisions require approved tolerances and human judgment. Small-panel model, formal variance components, database integration and real-world validation remain open.

## Outputs and regression tests

- `v4_diagnostics_SYNTHETIC.json`: covariance/correlation, VIF and error diagnostics.
- `v4_development_sweep_SYNTHETIC.json`: diagnostic sensitivity on development data.
- `v4_cap_sensitivity_SYNTHETIC.json`: synthetic engineering stress test only; never use real certification outcomes to tune cap.
- `v4_demo_report_SYNTHETIC.json`: report with calibration fingerprints, full evidence and both distance metrics.
- `v4_exports_SYNTHETIC/`: item/category/facilitator CSVs, plus `selected_metric_summary.csv` which is the authoritative selected metric summary (legacy exports retain v3 equal-item fields).
- `test_results_v4.txt`: tests for the v2/v3 baseline and v4 additions. Old v3 fixtures and modules retained for regression tests; use `pipeline_v4.py` for current workflow.
