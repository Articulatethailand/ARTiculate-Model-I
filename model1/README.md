# Model 1: communication features from facilitator annotations

Model 1 reads the facilitators' free-text video annotations and finds which features from the research workbook they describe. It counts how often each feature was noticed, groups the features into competency categories, ranks them, and writes a signal catalogue for Model 2. Everything runs on a local model through [Ollama](https://ollama.com), so no annotation text leaves the computer.

There are two ways to run it: the **Signal Discovery** page inside the app (for researchers), or the command line below. Both use the same code in `model1/src/` and the same models (`model1/src/defaults.js`).

## In the app: Signal Discovery

1. Install Ollama and the two models (see Setup below). Ollama must be running on the researcher's own computer.
2. Open the app and sign in as a researcher (or, in local preview, set **Preview as** to Researcher), then open **Signal Discovery** in the top bar. Facilitators do not see this page.
3. **Step 1** checks that Ollama and both models are ready. On the deployed site, Ollama also needs to accept requests from the site's address once: run `setx OLLAMA_ORIGINS "https://your-site-address"` in PowerShell, then quit and restart Ollama. If the browser asks to let the site reach devices on your local network, choose Allow. Running the app on `localhost` needs neither.
4. **Step 2** uses the notes facilitators saved in the app, an Excel export / notes JSON file, or **Sample notes (fake)**: the 54 notes from `model1/sample-data/fake_annotations.json`, built into the page for trying things out. Pick one recording for a quick run (FAKE-TA-004 has 6 completed notes); sample runs are also scored against the expected answers. The feature list is built into the app from `model1/catalogue/feature_catalogue.json` and loads automatically. If the workbook changes, re-extract it (and redeploy), or load the new workbook `.xlsx` or JSON on the page; that file is then used in that browser until you switch back to the built-in list.
5. **Step 3**: press **Find signals**. **Double-check every note** is on by default: a second model reads every note again and any disagreement is flagged for review (about 16 seconds more per note). Keep the tab open; you can switch to Review and back. If the tab closes, open the run and press **Resume**.
6. Results show the categories and ranked signals. Open a signal to see why it scored as it did, the workbook features it came from, and the facilitator notes behind it with the quoted words highlighted.
7. **Needs review** lists the notes a person should check, each with the reason: the second check disagrees, the model said it was unsure, the quoted words are not in the note, the behaviour is not in the Excel, or the note could not be read. Signals built on a flagged note show a "to review" badge. Tick **Reviewed** as you go; this is saved with the run.
8. Choose what goes to Model 2: tick or untick each signal, tick a category's box for all its signals, or use **Select all** / **Clear all**. Every signal starts ticked, and the choice is saved with the run. **Download for Model 2** saves only the ticked signals as `signal_catalogue.json`: ranks are renumbered within each category, signal and category ids stay the same so they trace back to the run, and a `selection` section lists what was left out.

Runs are saved in that browser (the last 10). To look at a command line run in the app, use **Open results from files** and choose `signal_catalogue.json` and `tags.jsonl` from its folder in `model1/output/` (`run_log.json` and `evaluation.json` add detail).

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
| `run_log.json` | Model name and digest, Ollama version, options, prompts, input file hashes, timings and every synthesis reply |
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

The model's own confidence label is not enough to find its mistakes: in testing, qwen3:8b said "high" for every tag, including all the wrong ones. A second model reading each note independently caught all 6 of its mistakes on the fake notes, while flagging 18 of 52 notes in total. So runs double-check by default (`--no-double-check` turns it off on the command line), and also flag the model's own doubts and the code checks below. The command line writes these to `review.json` and the second readings to `second_opinion.jsonl`; `signal_catalogue.json` marks each signal with `needs_review` and `review_reasons`, plus a `review_summary`.

1. **Tag** (model): each note is sent on its own with the whole catalogue. Ollama's JSON schema mode forces valid feature ids. The model must quote the words from the note; quotes that cannot be found in the note are left out of the counts.
2. **Count** (code): tags for the same feature in the same recording within 20 seconds count as one moment, even across facilitators. Notes that describe something outside the catalogue become new candidate behaviours.
3. **Group and write** (model): the counted features are grouped into 3 to 7 categories, then each category gets plain-language signals with an importance score from 1 to 5 chosen by the model. Ranks, ids and the facilitator, recording and note counts are worked out in code, not by the model.

Facilitators never see any of this. The output is for researchers and has `review_status: pending_facilitator_review`.

## Setup

Node 20 or newer and Ollama running locally.

```powershell
npm ci
ollama pull qwen3:8b
ollama pull qwen3.5:4b
```

## Choosing a model

By default `qwen3:8b` tags the notes and `qwen3.5:4b` groups them and writes the catalogue. This came from a test on the 52 fake notes on a laptop with a 4 GB NVIDIA T550 and 32 GB RAM (14 Dec 2026):

| Set-up | F1 on fake notes | Off-topic notes left untagged | Time per note | Catalogue step | Whole run |
| --- | --- | --- | --- | --- | --- |
| `qwen3:8b` for both | 77% | 2 of 2 | 29 s | 28 min | 53 min |
| `qwen3.5:4b` for both | 74% | 0 of 2 | 16 s | 14 min | 29 min |
| `qwen3:8b` tags, `qwen3.5:4b` catalogue (default) | 77% | 2 of 2 | 29 s | 9 min | 34 min |

`qwen3.5:4b` alone is fastest but tagged video-quality notes as communication features, which then showed up as a fake signal. Known weaknesses of both models: they did not report behaviours outside the catalogue, they usually return one feature per note, and most importance scores land between 4 and 5. These are prompt issues to work on next. The answers for the fake notes were written by us, so treat the numbers as a model comparison, not a measure of real accuracy.

Use `--model` and `--synthesis-model` (or `MODEL1_MODEL` and `MODEL1_SYNTHESIS_MODEL`) to try others.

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

`npm test` covers catalogue parsing, annotation loading, evidence checks, counting, the full pipeline with a fake Ollama, resuming and the handoff format. No model is needed.
