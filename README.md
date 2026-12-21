# ARTiculate Trusted Advisor annotation prototype

This prototype collects independent, timestamped free-text observations. Facilitators do not see the existing signal catalogue, rubric, model suggestions or examples. Researchers can review saved sessions and export the filtered shared data as an Excel workbook.

## Current configuration state

The frontend includes Supabase integration, but shared saving is inactive until a Supabase project is configured. If no Vite Supabase variables are present, the app opens a clearly labelled local preview mode. Preview data is not authenticated, shared, or suitable for research collection.

## Run locally (preview only)

Use Node.js 22 or newer. In Terminal, enter the repository directory and install the locked dependencies:

```bash
cd /path/to/ARTiculate-Model-I
npm ci
VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= npm run dev
```

The last command runs the local preview with backend variables blank for that process. It does not edit environment files or backend settings, and it also overrides any placeholder values in an existing `.env.local`. Leave `.env.example` as a template; copying its placeholder values into `.env.local` and running a plain `npm run dev` enables backend mode instead of the preview.

Open the Local URL printed in Terminal (normally `http://localhost:5173/`). The local preview opens directly. Select a demo recording, then **Select local video** using a synthetic or approved sample. Once the video is playable, capture a timestamp, write an observation, choose **Add note**, then **Save notes**. Notes stay in that browser; after refresh, select the video file again. This preview is not shared or authenticated and is not suitable for research collection.

If a saved preview cannot be opened, use **Retry opening preview** or choose another recording. **Reset saved local preview…** requires confirmation and removes only the selected recording’s saved local session. No data is reset automatically.

Press **Control+C** to stop the server. On later runs, enter the repository directory and repeat the startup command; reinstall dependencies only when needed after dependency changes.

## Configure Supabase

For an approved shared workspace, copy `.env.example` to `.env.local`.

Set these values in `.env.local`:

```text
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-publishable-anon-key
```

Only the public Supabase URL and publishable/anon key belong in frontend environment variables. Never put a service-role key in `.env.local`, source code, or a deployed frontend.

1. Create a Supabase project.
2. In the Supabase SQL editor, run [`supabase/migrations/20261211000000_trusted_advisor_annotations.sql`](</Users/glorylion/Web Development/ARTiculate/supabase/migrations/20261211000000_trusted_advisor_annotations.sql>), [`supabase/migrations/20261212000000_private_recording_videos.sql`](</Users/glorylion/Web Development/ARTiculate/supabase/migrations/20261212000000_private_recording_videos.sql>), [`supabase/migrations/20261214000000_external_video_links.sql`](</Users/glorylion/Web Development/ARTiculate/supabase/migrations/20261214000000_external_video_links.sql>) and [`supabase/migrations/20261214100000_assign_recordings_to_facilitators.sql`](</Users/glorylion/Web Development/ARTiculate/supabase/migrations/20261214100000_assign_recordings_to_facilitators.sql>). The external-link migration keeps video binaries outside Supabase Storage; the final migration makes ready recordings visible to all approved facilitators and backfills recordings already added.
3. Enable Email/Password in Authentication > Sign In / Providers, with sign-up allowed: people create their own accounts from the sign-in page. Keep **Confirm email** on so only real addresses get accounts.
4. Every new account starts as a **new facilitator** (see [Roles](#roles)). Accounts can also be created in Authentication > Users.
5. Make the first admin once from the SQL editor: `update public.profiles set role = 'admin' where email = 'you@example.com';`. After that, admins change everyone else's role on the **People** page.
6. Researchers can register a Recording ID, display name and private external video link from the Researcher dashboard. Ready recordings are automatically assigned to all facilitator profiles, so each facilitator sees the recording after signing in. The video remains in the external storage platform; Supabase stores the link and annotation data.

Example provisioning statements are included at the bottom of the migration. Run them from the Supabase SQL editor with real UUIDs.

## Shared-save migration required for this branch

Shared saves now call `save_annotation_session` to commit session status, note edits and note deletions together. The function locks existing sessions before checking the last saved timestamp. A failed note write rolls back the whole save; a stale browser receives a conflict instead of overwriting newer observations. The existing Excel export format is unchanged.

Before running this branch against an approved shared workspace, the new migration `supabase/migrations/20261215110001_atomic_annotation_saves.sql` must be reviewed and applied after the existing migrations. This repository change does not apply it automatically. Without that function, shared saves fail visibly and keep the unsaved observations open; there is no fallback to the previous partial-save flow. Local preview saving is unchanged.

Local checks include mocked shared-save browser tests and a transaction/RLS SQL regression script at `tests/database/shared-save.sql`. Run the SQL script only against a disposable local PostgreSQL/Supabase database with the repository migrations already applied, using a database owner connection, for example `psql "$LOCAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/shared-save.sql`. It creates synthetic fixtures inside a transaction and rolls them back. These checks do not verify the live project's migration state, authentication or configuration.

## Signal rubrics for Model 2

Apply the repository migrations in order, including [`20261215120000_rubric_scoring_model2.sql`](supabase/migrations/20261215120000_rubric_scoring_model2.sql), [`20261216120000_publish_signal_rubric.sql`](supabase/migrations/20261216120000_publish_signal_rubric.sql), [`20261216130000_clean_signal_rubric_names.sql`](supabase/migrations/20261216130000_clean_signal_rubric_names.sql), and [`20261216140000_assessment_role_at_submission.sql`](supabase/migrations/20261216140000_assessment_role_at_submission.sql). The publication functions restrict signal publishing to researchers and protect generated rubric versions. Confirming a selection saves an immutable rubric; the facilitator scoring screen retrieves it from Supabase. Preview mode stores it only in the current browser. If publication fails, the selection remains editable and can be sent again from Signal Discovery. Checklists export the currently selected signals, and a changed selection must be confirmed again to update Model 2.

New signal rubrics use names like `rubric_a1b2c3d4_2026-12-16` (or `rubric_sample_…` for synthetic runs). The short ID identifies the selection, and the date is the source run's UTC date. Existing rubrics keep their original names and assessments.

Facilitators choose saved rubrics in the scoring screen; the screen does not offer a manual rubric import. Confirmed signal rubrics are shown by category. Each checked signal contributes one point to its category and the overall total; unchecked signals are recorded as zero when the facilitator confirms that every signal was assessed. Model 2 continues to compare the individual 0/1 signal scores, so existing assessments and benchmark calculations keep their meaning. Legacy numeric rubrics continue to use their original scoring inputs.

The database records the facilitator's role with each new score: expert submissions can be added to the benchmark, while new-facilitator submissions can be evaluated. A later role change does not alter earlier submissions. Researcher submissions are shown as researcher scores and are not automatically used for either purpose. For scores created before role tracking, existing benchmark/evaluation classifications are preserved; otherwise the type is estimated from the account's role at migration and marked **role at setup**, because the original role was not recorded.

The transaction/RLS checks in `tests/database/publish-signal-rubric.sql` are for a disposable local database with migrations applied. Run them with `psql "$LOCAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/publish-signal-rubric.sql`. The script rolls its synthetic changes back. It does not verify the live project's setup.

## Workflow

Expert facilitators sign in, choose a Recording ID, and the associated private video loads automatically. They add timestamped observations and press **Save notes**. A session is unique per Recording ID and authenticated facilitator. Draft and Completed status are stored in the database. Preview mode still supports local video selection, but it is not shared.

Finish each observation with **Add note**, or cancel it, before saving the session. A new timestamp cannot replace an unfinished observation. Reloading a session or changing recordings offers Save, Discard and Cancel; leaving the workspace warns before discarding unsaved work. Browser refresh and tab closure use the browser's own unsaved-changes warning where supported. Failed local saves retain the open observations and allow another save attempt.

Researchers sign in with a profile whose role is `researcher`, open the Researcher dashboard, and register a unique Recording ID, display name and private external video link. The facilitator receives the link through the app, while notes and session metadata remain in Supabase. Researchers can filter saved sessions by Recording ID, facilitator and status, and export the visible sessions. The workbook contains `Notes`, `Sessions`, and `Summary` sheets. Sessions with zero notes remain visible and are not interpreted as negative evidence.

The existing export sheets, column names and column order are preserved. **Facilitator ID** contains the authenticated reviewer UUID, including in Summary, so reviewers who share a display name remain distinct.

## Roles

| Role | What they can do |
| --- | --- |
| New facilitator | Every new account starts here. Opens recordings and **scores** them (the Scoring tab); cannot annotate. |
| Expert facilitator | Annotates and scores recordings. Everyone who was a facilitator before roles were added became an expert facilitator. |
| Researcher | Review, Recordings (annotate and score their own sessions), Signal Discovery and Facilitator Assessment. |
| Admin | Only the **People** page: sees every account and changes roles. Admins don't see annotations. |

Roles are enforced by the database, not just the screens. A role can only be changed through the `set_user_role` function, which only admins can call; there is no direct way to edit a role, and the role in sign-up data is ignored. Role changes are serialized before the caller's current admin status is checked, and an admin cannot change their own role. Concurrent demotions therefore preserve at least one admin. Someone moved from expert to new facilitator keeps read access to their own past notes but can no longer change them. A role change applies the next time the person opens or reloads the workspace.

Roles need four migrations, run **one at a time** in this order (Postgres cannot use a new role value in the same transaction that adds it): [`20261216000000_four_roles.sql`](supabase/migrations/20261216000000_four_roles.sql), [`20261216000001_admin_role_management.sql`](supabase/migrations/20261216000001_admin_role_management.sql), [`20261216000002_facilitators_score_experts_annotate.sql`](supabase/migrations/20261216000002_facilitators_score_experts_annotate.sql), then [`20261216000003_serialize_admin_role_changes.sql`](supabase/migrations/20261216000003_serialize_admin_role_changes.sql). Then make the first admin (step 5 above). Projects with the earlier role migrations already applied must also apply the new serialization migration; merging the PR does not update a live database automatically.

After `npm ci`, run `LOCAL_TEST_DATABASE_URL="postgresql://owner:password@127.0.0.1:5432/disposable_test" npm run test:database` against a disposable local database with all migrations applied. This runs the role and shared-save SQL checks plus real two-connection tests for mutual demotion, a stale repeatable-read snapshot and rollback recovery. Synthetic concurrency fixtures are deleted afterward, and the SQL scripts roll back their fixtures. Never use the research database for these tests.

## Local frontend checks

Use Node.js 22 or newer. After `npm ci`, run:

```bash
npm test
npm run build
npx playwright install chromium
npm run test:ui
```

If Google Chrome is already installed, `PLAYWRIGHT_CHANNEL=chrome npm run test:ui` can use it instead of installing Chromium. Browser tests run a localhost preview, block non-local requests and use generated synthetic video and observations. They cover unsaved-change warnings, unfinished observations, playback-gated timestamp capture, damaged-preview recovery, keyboard-accessible dialogs, local save failures and reopening saved notes. Export tests round-trip an Excel workbook in memory to check reviewer identity, sheet/column compatibility, zero-note sessions and literal free text. These checks do not verify authentication, shared saving, permissions or live video storage.

## Security model

Row Level Security policies are included in the migrations. Expert facilitators (and researchers) can read and write only their own sessions and notes. New facilitators can watch and score ready recordings but cannot annotate. Admins can read accounts and change roles, but not annotations. Researchers can read the combined data and manage recording metadata. The facilitator identity comes from Supabase Auth and cannot be changed by editing an Assessor ID field because the workflow does not expose one. External video links must be restricted by the chosen storage platform; the app does not make a private link public or use a service-role key.

## Signal Discovery API

Signal Discovery can use the master feature catalogue, an imported researcher context, or both; researchers can download an Excel template for imported features. Saved contexts are shared through Supabase after applying [`supabase/migrations/20261217000000_signal_discovery_contexts.sql`](supabase/migrations/20261217000000_signal_discovery_contexts.sql); local preview stores them in the browser.

Before deploying the new app, apply [the analysis migration](supabase/migrations/20261221000000_signal_discovery_runs.sql) after the context migration. Signed-in researchers save their own Model 1 runs, original inputs, model responses, reviews, edits and selections in `signal_discovery_runs`. The policies require both the researcher role and ownership. Local preview still uses browser storage. A database error shows a retry action and never silently saves the analysis to the browser.

To bring older results into an account, choose **Runs → Import older runs from this browser** on the original computer, or use **Open results from files** with a **Download everything** JSON export. Import only your own work. Existing browser copies are preserved. Supabase keeps the private run until deletion, independent of published Model 2 rubrics.

Signal Discovery sends notes and the selected feature context to the SOCLAAS API. The API key always stays on a server and is never sent to the browser. It runs in one of two ways, chosen automatically by the address the app is opened at:

- **Local** (`localhost` / `127.0.0.1`, via `npm run dev` or `npm run preview`): a local server bridge runs each analysis in the background. It reads the API configuration from `~/Documents/ChatGPT/articulate/communication_signal_research/.env` by default, or from `SOCLAAS_ENV_FILE` or server environment variables. Runs continue if the browser is closed while the local server and computer stay on. Checkpoints and original notes are stored in the git-ignored `model1/output/signal-discovery-jobs/` folder until deleted.
- **Hosted** (any other address, e.g. Vercel): the researcher's browser tab runs the analysis step by step, and each AI call goes through the Vercel Functions in `api/signal-discovery/`. The relay accepts only signed-in accounts whose role is researcher (checked with Supabase on every call) and reads the key from the host's server-side environment. Keep the tab open during a run; if it closes, open the run and press **Resume**: successfully saved tags are reused from Supabase. Each AI step must finish within the function time limit (`vercel.json` requests 300 seconds); a step that takes longer fails with a message to resume.

Set `VITE_SIGNAL_DISCOVERY_MODE=local` or `hosted` to override the automatic choice. See [Model 1 setup](model1/README.md) for details.

Signal Discovery includes a completed synthetic example result that collaborators can view and download without an API key. Running a new analysis requires the SOCLAAS configuration.

## Deployment

The app deploys to Vercel from GitHub; every push to `main` redeploys automatically. Vercel detects Vite (`npm run build`, output `dist/`) and builds `api/signal-discovery/*.js` as functions.

In Vercel → Project → Settings → Environment Variables, add:

| Name | Value | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL | Also used by the relay to check the caller |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable (anon) key | Public by design |
| `SOCLAAS_BASE_URL` | SOCLAAS HTTPS API root | Server only: never prefix with `VITE_` |
| `SOCLAAS_API_KEY` | SOCLAAS API key | Server only: never prefix with `VITE_` |
| `SOCLAAS_MODEL` | Optional model name | Defaults to `deepseek-v4.1-flash` |

Redeploy after changing variables. Add the deployed URL to Supabase Authentication > URL Configuration if email links are enabled. Database migrations are not deployed by Vercel: apply new files in `supabase/migrations` before merging the code that needs them.

## Tested versus requiring external setup

The React production build and the unauthenticated/local-preview interface can be verified without external credentials. Supabase authentication, RLS permissions, shared saves, private signed playback, researcher uploads, conflict detection and researcher exports require a configured Supabase project, provisioned users, recordings and assignments; those cannot be claimed as tested until those credentials and records are supplied. The current local preview verifies the UI and note workflow but has no shared video storage.

## Model 2 scoring and integration checks

The current recording workspace includes Annotation and Scoring tabs. See [MODEL_2_V17.md](MODEL_2_V17.md) for the scoring schema and [MODEL_2_V19.md](MODEL_2_V19.md) for the synthetic demo. Shared scoring requires the existing `supabase/migrations/20261215120000_rubric_scoring_model2.sql` migration; local preview uses browser storage. The older Python research prototype is documented in [MODEL_2_V9.md](MODEL_2_V9.md).

An acknowledged score submission locks immediately using the saved score snapshot. A failed write keeps the draft available for retry. If a benchmark or evaluation saves but its list refresh fails, the page confirms the save and requires **Refresh assessments** before another action. Scoring reads all result pages, and benchmark/evaluation actions accept at most 200 assessments at a time in both preview and shared mode. Larger selections can be processed in successive batches. These reliability fixes require no additional database migration.

`tests/scoring-integration.spec.js` covers successful and failed submissions, reopening scores, paginated reads with a lower API row cap, failed pages, 200-record batches and refresh recovery using a mocked backend. `tests/previewDemoData.spec.js` covers the browser-only demo. These tests do not verify live authentication or database RLS. On staging, use separate facilitator and researcher accounts to verify own-score visibility, researcher access, duplicate rejection and persistence across browsers after applying the scoring migration through the team's existing process.
