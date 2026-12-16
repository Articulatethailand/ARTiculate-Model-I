-- Run as a database owner on a disposable LOCAL database with all migrations applied.
-- Synthetic fixtures and changes are rolled back; no external services are used.
begin;
set local plpgsql.check_asserts = on;
do $$ begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'Shared-save tests require a disposable local database.';
  end if;
end $$;

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'save-test-a@example.test'),
  ('10000000-0000-4000-8000-000000000002', 'save-test-b@example.test'),
  ('10000000-0000-4000-8000-000000000003', 'save-test-researcher@example.test');
update public.profiles set role = 'researcher' where id = '10000000-0000-4000-8000-000000000003';
-- New accounts start as new facilitators; the two annotating accounts must be experts.
update public.profiles set role = 'expert_facilitator' where id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002');
insert into public.recordings (id, recording_code, video_status) values
  ('20000000-0000-4000-8000-000000000001', 'SYNTHETIC-ATOMIC-1', 'ready'),
  ('20000000-0000-4000-8000-000000000002', 'SYNTHETIC-ATOMIC-2', 'ready'),
  ('20000000-0000-4000-8000-000000000003', 'SYNTHETIC-ATOMIC-PENDING', 'pending');
insert into public.annotation_sessions (id, recording_id, facilitator_id, created_at, updated_at) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '2020-01-01Z', '2020-01-02Z');
insert into public.notes (id, session_id, timestamp_seconds, note_text, created_at) values
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 12.345, 'Original synthetic note.', '2020-01-01Z'),
  ('40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', 20, 'Synthetic note to delete.', '2020-01-01Z');

create function pg_temp.save_snapshot(session_uuid uuid) returns jsonb language sql as $$
  select jsonb_build_object(
    'session', (select to_jsonb(s) from public.annotation_sessions s where s.id = session_uuid),
    'notes', (select coalesce(jsonb_agg(to_jsonb(n) order by n.id), '[]'::jsonb) from public.notes n where n.session_id = session_uuid)
  );
$$;
do $$ begin
  execute format('grant usage on schema %I to authenticated', (select nspname from pg_namespace where oid = pg_my_temp_schema()));
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);

do $$
declare
  sid uuid := '30000000-0000-4000-8000-000000000001';
  rid uuid := '20000000-0000-4000-8000-000000000001';
  sid2 uuid := '30000000-0000-4000-8000-000000000002';
  rid2 uuid := '20000000-0000-4000-8000-000000000002';
  original_revision timestamptz := '2020-01-02Z';
  before_save jsonb;
  saved jsonb;
  revision timestamptz;
begin
  before_save := pg_temp.save_snapshot(sid);
  -- Failure happens after updating status and deleting notes: ALL changes must roll back.
  begin
    perform public.save_annotation_session(sid, rid, 'completed', 'changed.mp4', original_revision,
      '[{"id":"40000000-0000-4000-8000-000000000003","timestamp_seconds":-1,"note_text":"Invalid synthetic note."}]');
    raise exception 'Expected a note constraint failure.';
  exception when check_violation then null;
  end;
  assert pg_temp.save_snapshot(sid) = before_save, 'Failed save changed session metadata, timestamps or notes';

  -- Retry the same revision: preserve IDs and creation times, edit, delete and add together.
  saved := public.save_annotation_session(sid, rid, 'completed', 'changed.mp4', original_revision,
    '[{"id":"40000000-0000-4000-8000-000000000001","timestamp_seconds":123.456,"note_text":"=Literal free text."},
      {"id":"40000000-0000-4000-8000-000000000003","timestamp_seconds":123.456,"note_text":"Second note at the same timestamp."}]');
  revision := (saved->>'updated_at')::timestamptz;
  assert (saved->>'id')::uuid = sid and (saved->>'created_at')::timestamptz = '2020-01-01Z'::timestamptz;
  assert revision <> original_revision;
  assert (select status = 'completed' and video_filename = 'changed.mp4' from public.annotation_sessions where id = sid);
  assert (select count(*) = 2 and min(timestamp_seconds) = 123.456 and max(timestamp_seconds) = 123.456 from public.notes where session_id = sid);
  assert (select created_at = '2020-01-01Z'::timestamptz and note_text = '=Literal free text.' from public.notes where id = '40000000-0000-4000-8000-000000000001');
  assert not exists (select 1 from public.notes where id = '40000000-0000-4000-8000-000000000002');

  before_save := pg_temp.save_snapshot(sid);
  begin
    perform public.save_annotation_session(sid, rid, 'draft', null, original_revision, '[]');
    raise exception 'Expected a stale-save conflict.';
  exception when serialization_failure then null;
  end;
  assert pg_temp.save_snapshot(sid) = before_save, 'Stale save overwrote newer data';
  begin
    perform public.save_annotation_session(sid, rid2, 'draft', null, revision, '[]');
    raise exception 'Expected a recording identity rejection.';
  exception when insufficient_privilege then null;
  end;
  assert pg_temp.save_snapshot(sid) = before_save;

  -- A failed FIRST save must leave no empty/completed session behind.
  begin
    perform public.save_annotation_session(sid2, rid2, 'completed', null, null,
      '[{"id":"40000000-0000-4000-8000-000000000004","timestamp_seconds":-1,"note_text":"Invalid first note."}]');
    raise exception 'Expected a first-save failure.';
  exception when check_violation then null;
  end;
  assert not exists (select 1 from public.annotation_sessions where id = sid2);
  perform public.save_annotation_session(sid2, rid2, 'draft', null, null, '[]');
  begin
    perform public.save_annotation_session('30000000-0000-4000-8000-000000000003', rid2, 'completed', null, null, '[]');
    raise exception 'Expected a competing first-save conflict.';
  exception when serialization_failure then null;
  end;

  -- Reusing a note ID from another owned session must not move/lose either note set.
  before_save := pg_temp.save_snapshot(sid2);
  begin
    perform public.save_annotation_session(sid2, rid2, 'completed', null, (before_save->'session'->>'updated_at')::timestamptz,
      '[{"id":"40000000-0000-4000-8000-000000000001","timestamp_seconds":1,"note_text":"Must not move this note."}]');
    raise exception 'Expected a cross-session note ID rejection.';
  exception when invalid_parameter_value then null;
  end;
  assert pg_temp.save_snapshot(sid2) = before_save;
  assert (select session_id = sid from public.notes where id = '40000000-0000-4000-8000-000000000001');

  -- Empty note arrays intentionally remove all notes in this session only.
  perform public.save_annotation_session(sid, rid, 'draft', null, revision, '[]');
  assert not exists (select 1 from public.notes where session_id = sid);
  perform public.save_annotation_session(sid2, rid2, 'draft', null,
    (select updated_at from public.annotation_sessions where id = sid2),
    '[{"id":"40000000-0000-4000-8000-000000000004","timestamp_seconds":2,"note_text":"Private reviewer A note."}]');
  -- Pending recordings remain unavailable for first saves under existing RLS.
  begin
    perform public.save_annotation_session('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000003', 'draft', null, null, '[]');
    raise exception 'Expected a pending-recording permission failure.';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Another facilitator sees neither sessions nor notes, cannot overwrite them,
-- and gets an independent session for the same recording, using Auth identity.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
do $$ begin
  assert not exists (select 1 from public.annotation_sessions);
  assert not exists (select 1 from public.notes);
  begin
    perform public.save_annotation_session('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'completed', null, '2020-01-02Z', '[]');
    raise exception 'Expected a non-owner rejection.';
  exception when serialization_failure then null;
  end;
  perform public.save_annotation_session('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 'draft', null, null,
    '[{"id":"40000000-0000-4000-8000-000000000005","timestamp_seconds":1.234,"note_text":"Other reviewer synthetic note."}]');
  assert (select count(*) = 1 and min(facilitator_id::text) = '10000000-0000-4000-8000-000000000002' from public.annotation_sessions);
end $$;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
do $$ begin
  assert (select count(*) = 3 from public.annotation_sessions), 'Researcher cannot review saved sessions';
  assert (select count(*) = 2 from public.notes), 'Researcher cannot review saved notes';
  begin
    perform public.save_annotation_session('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 'completed', null, '2020-01-02Z', '[]');
    raise exception 'Expected researcher write rejection.';
  exception when serialization_failure then null;
  end;
end $$;

set local role anon;
do $$ begin
  begin
    perform public.save_annotation_session('30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', 'draft', null, null, '[]');
    raise exception 'Expected anonymous execute rejection.';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
