# Model 2 V10 — Guided practice UI

This is a UI-only follow-up to V9. The statistical engine, local service, Model 1 discovery, registry and data contracts are unchanged. **Synthetic practice only**; this is not a production application.

## Upgrade existing V9

If you already have V9 running, back up the folder `src/facilitatorAssessment` and replace its three files with the ones in the V10 UI update ZIP. Keep all other V9 files, including `model2/demo_v9_SYNTHETIC/ui_demo_report_STAFF_ONLY.json`. Vite should reload; if not, restart the existing launcher. No new package installs are required. You can also use the complete V10 archive and follow the V9 launch instructions in `MODEL_2_V9.md`.

## Guided flow

1. **Scoring criteria**: use selected Model 1 criteria, or choose the sample. Review points, acknowledge that these are fictional practice criteria, save and continue. Optional statistical settings remain collapsed.
2. **Expert benchmark**: specify the common recordings with simple inputs. Issue independent forms and collect completed files. Collect a separate reviewed reference, check the files, explicitly confirm benchmark review, and approve. Existing benchmarks can be reused; new versions and calibration changes require deliberate selection in Research settings. No automatic benchmark approval.
3. **New assessment**: choose an approved benchmark, enter a short staff ID, create the assessment, issue the scoring form, and upload the returned file. The assignment remains bound to its release before scoring. The local offline file exchange is still necessary; this is not a shared-account workflow.
4. **Results**: compare individual scores, agreement and review flags. RMS, bootstrap, prediction regions and detailed diagnostics remain available under Research settings. The sample-results button displays the existing fictional V9 report, not a newly executed assessment or a saved result.

The original research controls remain accessible via **Research settings** and collapsible sections. No new statistical assumptions or thresholds are introduced. Binary wording in the offline form now describes what 0 and 1 mean, with N/A and uncertainty kept distinct. Researchers still review scoring definitions and point values before use. Local recording IDs are still entered manually; recording selection from a shared library, shared logins, secure role-based assignment and in-app submission remain future production work. If using a custom scenario after restoring a previously saved rubric, select/configure the matching scenario in the recording inputs as appropriate; sample defaults are not real company criteria.

## Checks

Both edited JS/JSX files parse successfully with TypeScript. The 12 existing V9 integration/boundary tests passed after the offline-form wording change. The full React/Vite application was not built or browser-tested here (locked npm dependencies unavailable); the guided screen needs a local visual check. No live Supabase or real data changes.
