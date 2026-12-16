# V19: local demo data

Apply after V18. Run the existing local launcher (`python model2/launch_local.py`).
Do not copy the placeholder values in .env.example into a production configuration.

1. Preview as Researcher, open Facilitator Assessment and select Load demo data.
2. TA-DEMO-001 opens with the shared example rubric, two components, five example experts and two example new facilitators. The suggested types are editable and no assessment is used yet.
3. Select Expert, tick the select-all checkbox, then Add to benchmark.
4. Select New, tick the select-all checkbox, then Evaluate selected. Inspect View scores.
5. DEMO-N1 should show 80% score, 88% expert score, 60% exact agreement. DEMO-N2 should show 70%, 88%, 20%. Both have Pending validation status.
6. On refresh, search TA-DEMO-001 again; used rows stay locked. Load demo data again preserves them.
7. Preview as Facilitator, choose TA-DEMO-001 and open Annotation to inspect five fictional notes if there was no saved session. In Scoring choose Trusted Advisor example, enter DEMO-E1 and inspect the submitted score. For manual entry, use TA-DEMO-002 and a fresh preview facilitator ID (e.g., DEMO-N3).

The fixtures exist only in the browser's local storage, not Supabase, and do not provide a playable video. Choose your own local video to test playback and capturing new notes. The fixture records one preview annotation session, not separate annotation sessions for each synthetic rater. The demo button preserves existing scores, notes and the immutable usage ledger. It does not reset completed tests, calibrate the model, or replace genuine training/validation data. In configured Supabase mode, the button and preview recording dropdown are absent; the existing authenticated workflow is unchanged.
