# Model 2: video-based scoring workflow (V17)

Apply on top of the V16 single-page patch. This changes only the frontend integration, a new rubric scoring module, a new migration and tests. The existing Python research engine and Model 1 annotation and discovery implementations remain in the repository. The new flow does **not** yet run the prior Python calibration/bootstrapping workflow: its reference is a descriptive independent expert panel, not the previously required adjudicated reference. Do not treat the new output as a validated certification. No existing packet-based submissions are migrated automatically.

## Local preview

Use `python model2/launch_local.py` as before (the new interface can also run with `npm run dev`). In local preview, use fictional data only; browser storage is separate from Supabase. Do not configure a live project for this smoke test.

1. Preview as Facilitator, choose `TA-DEMO-001`, Open, then select Scoring. The existing Annotation tab is unchanged; the video remains available in Scoring.
2. Enter a preview-only facilitator ID such as `E1`. Use Rubric template to download an illustrative JSON, then Import rubric. Score every component and Submit scores.
3. Change the preview facilitator ID to `E2`, choose the same rubric, submit a different set of scores. Repeat with `N1`. The ID field is **only** available in preview; actual users are identified by their authenticated Supabase profile.
4. Preview as Researcher, open Facilitator Assessment, search `TA-DEMO-001`. Choose the correct rubric version, classify E1 and E2 as Expert and check both; Add to benchmark. Choose N1 as New, check it and Evaluate selected. Open View scores to inspect component-level results. Refresh/search again and confirm used records cannot be added again.
5. Use Annotation to check that notes and video playback still work. Researcher mode also has access to Annotate.

## Rubric import format

JSON: `{ "name":"Rubric name", "version":"1", "components":[{"id":"C1","label":"Criterion","max":5}] }`.
CSV or first sheet of XLSX: headers `name,version,id,label,max`; each row is one component, with consistent name and version. Maximum must be a positive whole number; score is an integer from zero to maximum. No arbitrary PDF/Word parser or weighted/negative/N/A criteria yet. Existing company rubric spreadsheets need conversion to this explicit format; confirm the score scale before using real data. A name/version is immutable; if imported content differs, choose a new version. Same rubric can be reused by multiple users. Rubrics are available to approved accounts; the researcher is responsible for selecting the company-approved version for comparisons. No automatic rubric approval workflow in this prototype.

## Supabase (only after local review and team approval)

Review `supabase/migrations/20261215120000_rubric_scoring_model2.sql` against the shared project's existing schema. Apply using the team's established migration process (or Supabase SQL editor once, on a staging project first). Do not run against production without approval. Requires migrations through 20261215110000, including is_facilitator()/is_researcher(). No new access roles; expert/new is a model usage designation for an individual assessment. Researcher can annotate their own session, and alone can read the usage ledger and mark benchmark/evaluation. Facilitator can read rubrics and own submissions only. Database writes occur through authenticated RPC functions; the database derives owner and totals rather than trusting caller-provided values. Duplicate submission is rejected by unique(video, facilitator, rubric) and duplicate usage by primary key on assessment ID. Benchmark/evaluation classification is immutable in this iteration. Evaluation uses an immutable snapshot of expert assessment IDs; score revisions, reruns against later benchmarks, and model-wide calibration/validation are future work. No production data is changed by applying the Git patch.

## Interpretation

Each video/rubric combination is evaluated separately; each expert contributes once in that combination. The mean expert total is the arithmetic mean of their score percentages. Per-component reference is the expert mean; agreement is the fraction of expert ratings exactly matching the candidate, averaged across components. RMS normalized deviation is calculated in code but not displayed. Two experts is only a minimum software gate for comparison, not an adequate validation sample; four or five experts are preferable for the initial pilot. The status is Pending validation, not a pass or fail or probability. Cross-video weighting, independently calibrated thresholds, reviewed references, bootstrap/prediction regions and certification integration require additional design/testing. Used submissions cannot be corrected in place in V17; a controlled revision/version protocol is not implemented yet. Local preview is single-browser simulation, not a secure multi-user database.

## Verification

`node --test tests/rubricScoring.test.js tests/model2Result.test.js` (13 tests passed in development container). JSX parser checks passed. Full React build, browser smoke tests, and Supabase migration/RLS integration tests must be run on a configured environment; npm packages and a PostgreSQL/Supabase instance were unavailable here. The previous local Python engine is not modified.
