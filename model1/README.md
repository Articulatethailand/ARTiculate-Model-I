# Model 1: communication features from facilitator annotations

Model 1 reads the facilitators' free-text video annotations and finds which features from the research workbook they describe. It counts how often each feature was noticed, groups the features into competency categories, ranks them, and writes a signal catalogue for Model 2. The model runs through the SOCLAAS API. Facilitator notes and the feature catalogue are sent to SOCLAAS; ensure they are approved for this use.

There are two ways to run it: the **Signal Discovery** page inside the app (for researchers), or the command line below. Both use the model configured in the SOCLAAS environment file.

## In the app: Signal Discovery

1. Configure SOCLAAS and start the app locally (see Setup below).
2. Open the app and sign in as a researcher (or, in local preview, set **Preview as** to Researcher), then open **Signal Discovery** in the top bar. Facilitators do not see this page.
3. **Step 1** checks that the local API bridge has configuration. The API key and model access are checked when the run starts.
4. **Step 2** uses the master catalogue from `model1/catalogue/feature_catalogue.json` by default. Updating the master requires re-extracting the catalogue and redeploying the app. Uncheck **Include master context** to use only a selected imported researcher context; with both selected, researcher features are added to the master catalogue. At least one is required. Runs without the master use general communication prompts instead of the finance-specific master instructions. Download the Excel context template, fill in Category, Feature name, Observable behaviour and the optional Example, then import and save it. To change features, edit the Excel file and import it again. Feature IDs are assigned automatically (F001, F002, ...). In the shared app, contexts are saved as immutable versions in Supabase and can be selected by researchers; local preview uses this browser only. Importing an updated context creates a new version. Apply `supabase/migrations/20261217000000_signal_discovery_contexts.sql` to enable shared storage. A run saves a snapshot of the combined catalogue for review, resume and rebuild.
5. **Step 3** uses the notes facilitators saved in the app, an Excel export / notes JSON file, or **Sample notes (fake)**: the 54 notes from `model1/sample-data/fake_annotations.json`, built into the page for trying things out. Pick one recording for a quick run (FAKE-TA-004 has 6 completed notes); sample runs are also scored against the expected answers.
6. **Step 4**: press **Find signals**. Runs read each note once. On a hosted deployment keep the tab open until the run finishes and the save completes. Locally, the server continues the run if you close the browser tab. Keep the server running and the computer awake; reopen Signal Discovery to see progress and results. If the server stops, reopen the run and press **Resume**.
7. Results show the categories and ranked signals. Open a signal to see why it scored as it did, the workbook features it came from, and the facilitator notes behind it with the quoted words highlighted.
8. **Needs review** lists the notes a person should check, each with the reason: the model said it was unsure, the quoted words are not in the note, the behaviour is not in the Excel, or the note could not be read. Signals built on a flagged note show a "to review" badge. Press **Mark as reviewed** as you go; this is saved with the run.
   Under each flagged note, decide what each match should be: **Keep** it, **Change** it to a suggested or other feature, or **Remove** it. You can also count a possible match, drop a new behaviour, or add a missed feature. Press **Mark as reviewed** when finished. Decisions on unreviewed notes remain saved but aren't used in a rebuild; unchanged matches on reviewed notes count as confirmed. **Rebuild signals** creates a new run from reviewed notes without reading the notes again and keeps the original. The new run records review changes and `provenance.reviewed_from`; grouping is redone, so categories and signal ids can differ.
9. Choose what goes to Model 2: tick or untick signals, then press **Confirm & send to Model 2**. Signals with an importance score of 4.5 or above are always included: they show an **Always included** badge instead of a tick box, and **Clear all** keeps them. The app saves a versioned rubric in `scoring_rubrics` via the researcher-only `publish_signal_rubric` Supabase RPC. Only selected IDs, wording and categories are shared; original facilitator notes and model rationales are not included. Local preview saves the rubric in that browser instead. After a successful send, **Sent to Model 2** marks the same selection; **Send again** is available if needed. The sent indicator uses the last publication stored with this run. If the save fails, the selection remains editable and the same button retries it. Sending the same selection reuses the same rubric version. You can change the selection or wording and send it again; existing rubrics and assessments remain unchanged. PDF, Word and Excel checklists export the currently selected signals. Confirmation does not approve the rubric.
   Before confirming, select **Edit** above the signal list, then select a signal to edit it in the popup. Save or cancel the edit; **Restore original** returns the original wording. Select **Edit** again to return to browsing. The original wording remains visible, and the handoff records it in `manual_edit`. Linked notes and importance scores refer to the original model result and are not automatically checked or recalculated for your edit. Edits are saved with the run and included in the confirmed JSON and checklists. A new or rebuilt run starts with its own wording; edits are not carried forward automatically.
10. Export a checklist with **Download Word**, **Download Excel**, or **Print / Save as PDF** (choose Save as PDF in the print dialog). It contains the selected signals, grouped by category, with an unchecked **Observed** box and a comments field for each. These documents do not upload completed answers. In a facilitator's recording workspace, **Scoring** lists saved rubric versions automatically; signal rubrics use observed checkboxes. The facilitator must confirm all signals were assessable before submitting, at which point unchecked items are recorded as not observed. This workflow does not yet support per-signal N/A or comments. Excel 365 and Excel 2024 support the clickable in-cell checkboxes; older Excel versions show their underlying FALSE/TRUE values. Selections remain editable in the browser; each published rubric is immutable and shared through Supabase.
11. For a confirmed run based on app notes, **Prepare updated version** reloads the saved notes and sets up a new run. Review its recording and draft filters and the feature list, then press **Find signals**. It re-analyses the selected notes, including newly saved eligible notes, and records the confirmed parent in the new catalogue; prior review decisions do not carry forward. Review and confirm the new version separately. The earlier confirmation stays with its original run. Expertise is not inferred or tracked: all notes that meet the selected filters are eligible.

Signed-in researchers can open the same private analysis on any device using their account. Wait for **Saved in Supabase** before closing the tab. On a save failure, keep the tab open and click **Retry**. A stale copy cannot overwrite a newer revision. Download any unsaved work before reloading. To import an earlier analysis, use **Import older runs from this browser** or select the JSON from **Download everything** under **Open results from files**. Importing an export creates a new analysis without publishing a rubric or rerunning the AI. An older export can only restore the fields it contains.

Local background runs and their original notes also have a server checkpoint in the git-ignored `model1/output/signal-discovery-jobs/` folder until deleted. Only unsigned local preview keeps a browser index of recent runs. Deleting a run from the app also removes its server checkpoint. To look at a command line run in the app, use **Open results from files** and choose `signal_catalogue.json` and `tags.jsonl` from its folder in `model1/output/` (`run_log.json` and `evaluation.json` add detail).

Signal Discovery also includes **Example result — 52 synthetic notes**, so collaborators can view and download a completed result without an API key. The example is the saved 14 December 2026 SOCLAAS sample run; it used a second pass before that feature was removed. Its fast-speaking note has an explicitly identified manual example label (present, negative), because the original run did not record a view for new behaviours. Other missing values are saved as not recorded, not guessed. The example contains only invented notes and is not a fresh run or validated research findings. Selections and review ticks are stored in the viewer's browser.

## On the command line

**Inputs**

1. The feature catalogue, extracted from the research workbook (`Trusted_Advisor_Combined_With_Labelling_Guide.xlsx`): signals G001 to G063, the insurance rows I001 to I039, competencies and LG-1.0 links. See [`catalogue/feature_catalogue.md`](catalogue/feature_catalogue.md).
2. Facilitator annotations: the researcher export from the app (`Notes` sheet), or the same fields as JSON.

**Output** (one folder per run in `model1/output/`, which git ignores)

| File | What it is |
| --- | --- |
| `signal_catalogue.json` | The Model 2 handoff, in the format of [`contract/sample_signal_catalogue.json`](contract/sample_signal_catalogue.json) plus traceability fields |
| `tags.jsonl` | One line per note: the features found, the quoted evidence and whether that quote was found in the note |
| `feature_counts.json` | Per feature: notes, distinct moments, facilitators, recordings, present/absent and positive/negative counts |
| `run_log.json` | Provider, model, options, prompts, input file hashes, timings and every synthesis reply |
| `evaluation.json` | Only with `--gold`: scores against the fake answers |

## What goes in git

[`.gitignore`](.gitignore) in this folder keeps research data out of the repository.

| In git | Kept out of git |
| --- | --- |
| Code (`cli.js`, `src/`, `scripts/`) and `tests/model1.test.js` | `output/`: run results, which contain facilitator notes once real data is used |
| `catalogue/`: the extracted feature list, so everyone codes against the same version | Real annotation exports and the research workbook (any `.xlsx`, `.xls`, `.csv` here) |
| `contract/`: the agreed Model 2 format | `data/`: put real exports here when running locally |
| `sample-data/`: synthetic notes and their export | Reports (`.docx`, `.pdf`) and benchmark logs (`.log`) |

To hand results to Model 2, send `output/<run>/signal_catalogue.json` directly rather than committing it.

## How it works

The model’s own confidence label is not enough to find its mistakes. The app and command line accept medium-confidence feature matches even when the model records a doubt. The explanation stays in the tag. Low-confidence matches, doubts on other confidence levels and independent issues such as unverified quotes still trigger review. The command line writes review items to `review.json`; `signal_catalogue.json` marks each signal with `needs_review` and `review_reasons`, plus a `review_summary`.

1. **Tag** (model): each note is sent on its own with the whole catalogue. A note may receive both linked general and industry features when it supports both; the sector-specific feature still requires sector-specific evidence. The model records its confidence and any doubts for each match. The response is checked against the expected schema and feature IDs, and invalid responses are retried. The model must quote the words from the note; quotes that cannot be found in the note are left out of the counts.
2. **Count** (code): tags for the same feature in the same recording within 20 seconds count as one moment, even across facilitators. Notes that describe something outside the catalogue become new candidate behaviours.
3. **Group and write** (model): the counted features are grouped into 3 to 7 categories, then each category gets plain-language signals with an importance score from 1 to 5 chosen by the model. Ranks, ids and the facilitator, recording and note counts are worked out in code, not by the model.

Linked general and industry features retain their relationship and shared-note counts during synthesis. A shared note may contain the same observation or different behaviours; the model is instructed to avoid treating the same observation as independent evidence. When features are combined into a signal, its note, facilitator and recording counts are deduplicated, and the handoff retains `source_feature_links`. Grouping and scores are model judgments, not guaranteed deductions from the overlap count.

New runs ask for one specific, observable action per checklist signal, with conditions when needed. A broad feature can support more than one signal: the model selects the relevant source note IDs for each, and counts are calculated from those notes rather than copying the whole feature's counts to every signal. IDs are checked against the feature's notes, but whether a note actually supports an action is still a model judgment that needs human review. Source notes that the model does not assign are excluded from signal counts and reported in the run warnings. Importance remains the model's research-priority rating; it is not the facilitator's checkbox score. Existing published rubric versions are not rewritten.

The model can record uncertain nonessential extra matches in `possible_features`. They are visible in **Possible matches**, saved in the tags and full-run download, but excluded from counts, signals and the Model 2 catalogue. The model is instructed to mark a possible match for review if it could materially change the interpretation; notes with only possible matches and possible matches in the catalogue's Concerns category are also flagged. This is a triage aid, not a guarantee of correctness; the review tick does not edit tags.

For each matched feature and new behaviour, the model records whether the **named observed behaviour** was present, absent or unclear, and whether the facilitator's view was positive, negative, neutral or unclear. For example, speaking too fast can be present and negative, even if the final signal describes the desired pace positively. These are model interpretations for human review, not scores of the person in the recording. The page lists each note's tags under **Catalogue matches**, with new behaviours marked **New**; the present/absent and view values are kept in the downloads and in each signal's facilitator view summary.

Each generated signal includes `evidence_observations` linking note IDs to source features or new behaviours and their recorded direction, plus an `observation_summary` counting distinct notes by view and occurrence. The same note can count under more than one view when it has multiple observations. The Model 2 download retains this metadata without adding the full annotation text. Older results are enriched only from values they already recorded; missing values stay `not_recorded`. An explicit `manual_example` source marks the one manually labelled synthetic example.

Facilitators never see any of this. The output is for researchers and has `review_status: pending_facilitator_review`.

## Setup

Use Node.js 22 or newer and install dependencies with `npm ci`. By default, the local server and CLI read `SOCLAAS_BASE_URL`, `SOCLAAS_API_KEY` and `SOCLAAS_MODEL` from `~/Documents/ChatGPT/articulate/communication_signal_research/.env`. Set `SOCLAAS_ENV_FILE` to use another file, or set the three variables in the environment. The model is `deepseek-v4.1-flash` when omitted or set to `default`, matching the research project. Keep the key in the server environment or the private file, never a `VITE_` variable.

Start the application with `npm run dev` and open the local address. The local bridge keeps the key server-side and is deliberately restricted to local requests. `npm run preview` also includes the bridge. A static deployment does not include this bridge; a separately secured server integration is required for shared deployment.

For shared Model 2 rubrics, apply `supabase/migrations/20261215120000_rubric_scoring_model2.sql` and then `supabase/migrations/20261216120000_publish_signal_rubric.sql` using the project's migration process. Without the latter, the selection stays locally locked and publication reports an error with a retry option. `tests/database/publish-signal-rubric.sql` checks permissions, immutable retry behaviour and facilitator read access on a disposable local Supabase database; it is not a live database test.

The browser can reconnect to background jobs only while the local server is running. A server restart interrupts any active job; resume reuses saved note tags, while grouping and writing are restarted. Older runs resume without making a second pass, and completed older results remain viewable. The configuration check does not contact SOCLAAS, so a valid key, model access and network connection are confirmed on the first request. Older Ollama runs can still be opened for review, but cannot be resumed with the new provider; start a new run.

## Run

```powershell
# 1. extract the catalogue again whenever the workbook changes
npm run model1 -- extract --workbook "C:\path\to\Trusted_Advisor_Combined_With_Labelling_Guide.xlsx"

# 2. run on an export from the app
npm run model1 -- run --annotations "C:\path\to\export.xlsx"

# fake data, scored against the expected answers
npm run model1:fake
npm run model1 -- run --annotations model1/sample-data/fake_annotations_export.xlsx --gold model1/sample-data/fake_annotations.json --data-status "Synthetic test data"
```

Useful options: `--include-drafts`, `--limit 5` for a quick try, `--run-dir <folder>` to resume a run that stopped. `npm run model1 -- help` lists everything.

## Fake data

`sample-data/fake_annotations.json` holds 54 invented notes (2 in Thai, 2 in a draft session) for 4 fake recordings and 3 fake facilitators. Each note has a `gold` block listing the features we expect plus acceptable alternatives. `npm run model1:fake` turns it into the same xlsx the app exports, using the app's own export code, without the gold answers. The scores from `--gold` only help compare models; they are not research results.

## Tests

`npm test` covers catalogue parsing, annotation loading, evidence checks, counting, the full pipeline with a fake model, resuming and the handoff format. No model is needed.
