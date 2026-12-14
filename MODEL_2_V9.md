# Model 2 V9 — combined local prototype

**Synthetic pilot only.** This is a copy of Model I commit `b50a61b81624208c2395e469264dc8b1a1f2695f` with Model 2 V8 and a new local research UI. No remote repository was modified. No real recordings, credentials or live Supabase changes are included. Model 1 discovery code is unchanged; only its results page and app navigation gain a local handoff.

## Run on your computer

Requirements: Node 20+ (use the version recommended by the existing project), Python 3.10+, NumPy. Ollama is needed only when running Model 1 discovery, not for the provided Model 2 demonstration.

From the repository root, in a terminal:

```sh
npm ci
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r model2/requirements.txt
python model2/launch_local.py
```

Windows: activate with `.venv\Scripts\activate`; depending on the Python installation use `py` instead of `python3` for creating the venv. Open http://127.0.0.1:5173, select **Preview as → Researcher**, then **Facilitator Assessment**. The launcher starts the Python service on port 8765 and Vite on 5173, both loopback only. Stop with Ctrl+C. It deliberately blanks the Supabase environment for this preview. The tab and direct handoff are enabled only in local development with the launcher, not on a production static build. No external LLM calls are made by Model 2.

The staff workspace persists under `~/.articulate-model2/synthetic-v9` (SQLite and JSON). Use a fresh workspace for a fresh demo; archive or rename the old **synthetic** directory after stopping the service if you want to repeat the exact identifiers. Do not place confidential data in the prototype. Unsaved UI settings and imported files must be re-entered/reimported after refresh; prepared rubrics, frozen releases, assignments and completed evaluations can be reopened.

## Quick demonstration (no Ollama or video required)

1. Step 01: click **Load sample catalogue**. Keep `pilot-v1`, `DEMO-SCENARIO`, all 12 signals with one point each, no signal cap, equal signals, 95% coverage, empty advanced settings. Tick synthetic acknowledgement and **Prepare rubric**.
2. Step 02: import `model2/demo_v9_SYNTHETIC/bank_SYNTHETIC.csv` using the bank CSV input. Click **Check readiness**. It contains 2 fictional recordings, 5 experienced raters and a separate reviewed reference. It is not discovery data.
3. Step 03: type `SYN-DEMO` for the approval reference. Leave roster `[]` and release type Initial. Click **Freeze release**.
4. Step 04: keep candidate `NEW1` and the frozen release selected. Click **Create assignment** before importing `model2/demo_v9_SYNTHETIC/candidate_SYNTHETIC.csv` and **Evaluate facilitator**.
5. Step 05: inspect the report. Expected RMS 40.82 pp; exact item agreement 83.33%; mean signed total bias 0 pp; formal 95% region unavailable (0 independent calibration profiles); human review required. See the provided JSON report. These numbers are deliberately fictional.

For the full human workflow instead of CSV: issue individual experienced, reviewed-reference and (if available) approved calibration forms from Step 02. Download HTML, send to each assessor independently, open in their own browser and select the matching local video, score each item and export the completed JSON. Staff import the returned files. The form is offline; it contains no reference scores or statistical thresholds. N/A and uncertainty need explicit explanations; uncertainty cannot silently become zero. A reviewed reference must be produced by authorised experts, not by the software. After the release is frozen, create a candidate assignment in Step 04 and download that candidate's independent form. Only the staff workspace displays the benchmark and discrepancies. A candidate need not use the staff application.

## Model 1 transfer

In the existing Signal Discovery results, select desired signals and use **Open in Model 2** (local launcher only). Alternatively import the existing `Download for Model 2` JSON. Importing `Download everything` or using direct handoff also retains the full discovery catalogue; the selected catalogue becomes the Model 2 source inventory. The source inventory's scores are collected in full, even when a smaller statistical cap is configured. Signals excluded upstream have no score observations and need new collection if later introduced. IDs may be recycled across Model 1 runs, so the full catalogue/run metadata and versioned hashes are retained. Model 1 ratings are LLM-generated importance estimates, not approved scoring weights. Point maxima and actual applicability definitions still require human agreement.

Optional advanced configuration example: `{"DEMO-SCENARIO":{"SIG-001":3}}` for scenario-specific maxima. Practical policy example (illustrative, not approved): `{"max_profile_rms_pp":40,"max_abs_bias_pp":10,"critical_items":{"SIG-001":0}}`. Leave `{}` if no tolerance approved. All of this must be fixed before candidate evaluation. The cap is applied only inside the source inventory; changing signals/definitions/weights requires a new protocol or additional scores as appropriate. Separate development CSV enables real diagnostic functionality (use only synthetic data here).

## Architecture and changes

- `src/main.jsx`: local-only researcher tab; in-memory handoff callback.
- `src/signalDiscovery/SignalDiscoveryPage.jsx`: optional direct handoff; existing export preserved.
- `src/facilitatorAssessment/`: staff workspace and offline packet generator; no changes to first-stage note capture.
- `model2/`: unmodified V8 statistical modules and regression tests plus `local_workflow.py`, `launch_local.py`, V9 tests and synthetic demo CSVs. `local_workflow.py` adapts JSON/CSV to V8, invokes its registry and report, and archives original/selected catalogues.
- `vite.config.js`: local development proxy, ephemeral launcher token, loopback and same-origin POST restriction. The data directory is outside the Vite repository root. No deployment endpoint.
- `.gitignore`: local registry/cache exclusions.

## Verification and limitations

150/150 existing Python tests passed in two batches (96 + 54). 12/12 integration/boundary tests passed: actual Model 1 JS assembly and selection → V8 preparation → expert packet imports → reference freeze → candidate assignment → evaluation → report; 19 independent fictional calibration profiles; invalid input and wrong packet rejection; cap preservation; direct HTTP token check; Chromium in-memory rendering of exported HTML, form validation and download/import roundtrip. The modified JS/JSX files passed TypeScript parser syntax checks. Chromium local `file://` navigation was restricted in the execution environment, so the offline form was tested with the same generated HTML loaded into a browser page rather than by opening a downloaded local file.

**Not verified:** `npm ci` could not fetch the locked frontend dependencies in the execution environment, so the full React build, Vite proxy in a browser, and original Node/Playwright suite have not been executed. Run `npm ci`, `npm run build`, `npm test`, `npm run test:ui` locally. The provided prototype code is not a production-ready deployment. The local preview is not real role-based authorization, and the offline packet does not prove identity or video integrity. Staff have access to all reports; do not share staff workspace or files with candidates. Offline forms require independent assessment procedures and staff verify that the selected file is the correct video. No automatic promotion or certification. Live Supabase, shared accounts, production security, real-data validation and approved tolerances remain outstanding.

Run V9 tests independently from the root with `cd model2 && python -m unittest test_integration_v9 test_http_and_packet_v9 -v`. The Chromium test uses optional Python Playwright and a system Chromium/Chrome; it skips if not installed. All statistical tests: `python -m unittest discover -v` from `model2/`. The existing V8 research CLI remains available. See `model2/README.md` for mathematical methodology.
