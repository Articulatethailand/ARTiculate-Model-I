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
3. Enable Email/Password in Authentication > Sign In / Providers. Disable public sign-up if the research team will provision accounts manually.
4. Create approved users in Authentication > Users. The migration creates a facilitator profile automatically for a new Auth user.
5. Promote a coordinator by setting their profile role to `researcher`.
6. Researchers can register a Recording ID, display name and private external video link from the Researcher dashboard. Ready recordings are automatically assigned to all facilitator profiles, so each facilitator sees the recording after signing in. The video remains in the external storage platform; Supabase stores the link and annotation data.

Example provisioning statements are included at the bottom of the migration. Run them from the Supabase SQL editor with real UUIDs.

## Shared-save migration required for this branch

Shared saves now call `save_annotation_session` to commit session status, note edits and note deletions together. The function locks existing sessions before checking the last saved timestamp. A failed note write rolls back the whole save; a stale browser receives a conflict instead of overwriting newer observations. The existing Excel export format is unchanged.

Before running this branch against an approved shared workspace, the new migration `supabase/migrations/20261215110001_atomic_annotation_saves.sql` must be reviewed and applied after the existing migrations. This repository change does not apply it automatically. Without that function, shared saves fail visibly and keep the unsaved observations open; there is no fallback to the previous partial-save flow. Local preview saving is unchanged.

Local checks include mocked shared-save browser tests and a transaction/RLS SQL regression script at `tests/database/shared-save.sql`. Run the SQL script only against a disposable local PostgreSQL/Supabase database with the repository migrations already applied, using a database owner connection, for example `psql "$LOCAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/shared-save.sql`. It creates synthetic fixtures inside a transaction and rolls them back. These checks do not verify the live project's migration state, authentication or configuration.

## Signal rubrics for Model 2

Apply [`20261215120000_rubric_scoring_model2.sql`](supabase/migrations/20261215120000_rubric_scoring_model2.sql), [`20261216120000_publish_signal_rubric.sql`](supabase/migrations/20261216120000_publish_signal_rubric.sql), then [`20261216130000_clean_signal_rubric_names.sql`](supabase/migrations/20261216130000_clean_signal_rubric_names.sql) to the shared Supabase project through the established migration process. The publication functions restrict signal publishing to researchers and protect generated rubric versions. Confirming a selection saves an immutable rubric; the facilitator scoring screen retrieves it from Supabase. Preview mode stores it only in the current browser. If publication fails, the locked selection can be retried from Signal Discovery.

New signal rubrics use names like `rubric_a1b2c3d4_2026-12-16` (or `rubric_sample_…` for synthetic runs). The short ID identifies the selection, and the date is the source run's UTC date. Existing rubrics keep their original names and assessments.

Confirmed signal rubrics are shown by category. Each checked signal contributes one point to its category and the overall total; unchecked signals are recorded as zero when the facilitator confirms that every signal was assessed. Model 2 continues to compare the individual 0/1 signal scores, so existing assessments and benchmark calculations keep their meaning. Legacy numeric rubrics continue to use their original scoring inputs.

The transaction/RLS checks in `tests/database/publish-signal-rubric.sql` are for a disposable local database with migrations applied. Run them with `psql "$LOCAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/publish-signal-rubric.sql`. The script rolls its synthetic changes back. It does not verify the live project's setup.

## Workflow

Facilitators sign in, choose an assigned Recording ID, and the associated private video loads automatically. They add timestamped observations and press **Save notes**. A session is unique per Recording ID and authenticated facilitator. Draft and Completed status are stored in the database. Preview mode still supports local video selection, but it is not shared.

Finish each observation with **Add note**, or cancel it, before saving the session. A new timestamp cannot replace an unfinished observation. Reloading a session or changing recordings offers Save, Discard and Cancel; leaving the workspace warns before discarding unsaved work. Browser refresh and tab closure use the browser's own unsaved-changes warning where supported. Failed local saves retain the open observations and allow another save attempt.

Researchers sign in with a profile whose role is `researcher`, open the Researcher dashboard, and register a unique Recording ID, display name and private external video link. The facilitator receives the link through the app, while notes and session metadata remain in Supabase. Researchers can filter saved sessions by Recording ID, facilitator and status, and export the visible sessions. The workbook contains `Notes`, `Sessions`, and `Summary` sheets. Sessions with zero notes remain visible and are not interpreted as negative evidence.

The existing export sheets, column names and column order are preserved. **Facilitator ID** contains the authenticated reviewer UUID, including in Summary, so reviewers who share a display name remain distinct.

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

Row Level Security policies are included in the migrations. Facilitators can read and write only their own sessions and notes for assigned recordings. Researchers can read the combined data and manage recording metadata. The facilitator identity comes from Supabase Auth and cannot be changed by editing an Assessor ID field because the workflow does not expose one. External video links must be restricted by the chosen storage platform; the app does not make a private link public or use a service-role key.

## Signal Discovery API

Signal Discovery uses the SOCLAAS API through a local server bridge. It reads the API configuration from `~/Documents/ChatGPT/articulate/communication_signal_research/.env` by default, or from `SOCLAAS_ENV_FILE` or server environment variables. Notes and the feature catalogue are sent to SOCLAAS; the API key stays on the server. Runs continue if the browser is closed while the local server and computer stay on. Checkpoints and original notes are stored locally in the git-ignored `model1/output/signal-discovery-jobs/` folder until deleted. See [Model 1 setup](model1/README.md) for details.

Signal Discovery includes a completed synthetic example result that collaborators can view and download without an API key. Running a new analysis still requires the local SOCLAAS configuration.

## Deployment

Build the frontend with `npm run build` and deploy the generated `dist/` directory to a static host. Signal Discovery requires a separately secured server integration in a shared deployment; the local-only bridge is available through `npm run dev` or `npm run preview`. Add the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` values to the host’s build environment, and add the deployed URL to Supabase Authentication > URL Configuration if email links are enabled.

## Tested versus requiring external setup

The React production build and the unauthenticated/local-preview interface can be verified without external credentials. Supabase authentication, RLS permissions, shared saves, private signed playback, researcher uploads, conflict detection and researcher exports require a configured Supabase project, provisioned users, recordings and assignments; those cannot be claimed as tested until those credentials and records are supplied. The current local preview verifies the UI and note workflow but has no shared video storage.

## Model 2 local synthetic pilot (V9)

See [MODEL_2_V9.md](MODEL_2_V9.md) for the combined local workflow. The existing annotation application remains unchanged for ordinary builds.
