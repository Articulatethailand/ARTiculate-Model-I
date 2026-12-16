-- Run as a database owner on a disposable LOCAL database with all migrations applied.
-- Synthetic fixtures and changes are rolled back; no external services are used.
begin;
set local plpgsql.check_asserts = on;
do $$ begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'Role tests require a disposable local database.';
  end if;
end $$;

-- Sign-ups start as new facilitators and keep their name; a role in sign-up data is ignored.
insert into auth.users (id, email, raw_user_meta_data) values
  ('50000000-0000-4000-8000-000000000001', 'roles-admin@example.test', '{}'),
  ('50000000-0000-4000-8000-000000000002', 'roles-admin-two@example.test', '{}'),
  ('50000000-0000-4000-8000-000000000003', 'roles-new@example.test', '{"display_name":"  Synthetic New  ","role":"admin"}'),
  ('50000000-0000-4000-8000-000000000004', 'roles-expert@example.test', '{}'),
  ('50000000-0000-4000-8000-000000000005', 'roles-researcher@example.test', '{}');
do $$ begin
  assert (select role = 'new_facilitator' and display_name = 'Synthetic New' from public.profiles where id = '50000000-0000-4000-8000-000000000003'), 'Sign-up did not default to new facilitator with the entered name';
  assert (select count(*) = 5 from public.profiles where role = 'new_facilitator' and email like 'roles-%');
end $$;
update public.profiles set role = 'admin' where id in ('50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002');
update public.profiles set role = 'expert_facilitator' where id = '50000000-0000-4000-8000-000000000004';
update public.profiles set role = 'researcher' where id = '50000000-0000-4000-8000-000000000005';
insert into public.recordings (id, recording_code, video_status) values ('60000000-0000-4000-8000-000000000001', 'SYNTHETIC-ROLES-1', 'ready');

set local role authenticated;

-- A new facilitator sees ready recordings and scores, but cannot annotate, read other accounts or change roles.
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000003', true);
do $$
declare
  rubric uuid;
begin
  assert exists (select 1 from public.recordings), 'New facilitator cannot see ready recordings to score';
  rubric := public.import_scoring_rubric('{"name":"Synthetic roles rubric","version":"1","components":[{"id":"c1","label":"Synthetic component","max":3}]}');
  perform public.submit_rubric_assessment('60000000-0000-4000-8000-000000000001', rubric, '{"c1":2}');
  assert (select count(*) = 1 from public.rubric_assessments), 'New facilitator score was not saved';
  assert (select count(*) = 1 from public.profiles), 'New facilitator can see other accounts';
  begin
    perform public.save_annotation_session('70000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 'draft', null, null,
      '[{"id":"80000000-0000-4000-8000-000000000001","timestamp_seconds":1,"note_text":"Must not save."}]');
    raise exception 'Expected new facilitator annotation rejection.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000003', 'admin');
    raise exception 'Expected non-admin role change rejection.';
  exception when insufficient_privilege then null;
  end;
end $$;

-- An expert facilitator annotates as before.
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000004', true);
do $$ begin
  assert exists (select 1 from public.recordings), 'Expert facilitator cannot see ready recordings';
  perform public.save_annotation_session('70000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 'draft', null, null,
    '[{"id":"80000000-0000-4000-8000-000000000002","timestamp_seconds":2,"note_text":"Synthetic expert note."}]');
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000004', 'admin');
    raise exception 'Expected expert role change rejection.';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A researcher reviews, annotates and edits their own session, but cannot change roles.
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000005', true);
do $$
declare
  saved jsonb;
begin
  assert (select count(*) = 1 from public.notes), 'Researcher cannot review notes';
  saved := public.save_annotation_session('70000000-0000-4000-8000-000000000009', '60000000-0000-4000-8000-000000000001', 'draft', null, null,
    '[{"id":"80000000-0000-4000-8000-000000000009","timestamp_seconds":3,"note_text":"Synthetic researcher note."}]');
  perform public.save_annotation_session('70000000-0000-4000-8000-000000000009', '60000000-0000-4000-8000-000000000001', 'completed', null,
    (saved->>'updated_at')::timestamptz, '[{"id":"80000000-0000-4000-8000-000000000009","timestamp_seconds":3,"note_text":"Edited synthetic researcher note."}]');
  assert (select note_text = 'Edited synthetic researcher note.' from public.notes where id = '80000000-0000-4000-8000-000000000009'), 'Researcher cannot edit their own note';
  delete from public.notes where id = '80000000-0000-4000-8000-000000000009';
  delete from public.annotation_sessions where id = '70000000-0000-4000-8000-000000000009';
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000003', 'expert_facilitator');
    raise exception 'Expected researcher role change rejection.';
  exception when insufficient_privilege then null;
  end;
end $$;

-- An admin sees every account and changes other people's roles, never their own.
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000001', true);
do $$
declare
  result jsonb;
begin
  assert (select count(*) = 5 from public.profiles where email like 'roles-%'), 'Admin cannot see every account';
  assert not exists (select 1 from public.notes), 'Admin can read annotations';
  result := public.set_user_role('50000000-0000-4000-8000-000000000003', 'expert_facilitator');
  assert result->>'role' = 'expert_facilitator';
  result := public.set_user_role('50000000-0000-4000-8000-000000000004', 'new_facilitator');
  assert result->>'role' = 'new_facilitator';
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000001', 'researcher');
    raise exception 'Expected own role change rejection.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_user_role('50000000-0000-4000-8000-0000000000ff', 'researcher');
    raise exception 'Expected missing account rejection.';
  exception when no_data_found then null;
  end;
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000002', null);
    raise exception 'Expected missing role rejection.';
  exception when invalid_parameter_value then null;
  end;
  -- Direct updates stay blocked: the function is the only way to change a role.
  update public.profiles set role = 'admin' where id = '50000000-0000-4000-8000-000000000005';
  assert (select role = 'researcher' from public.profiles where id = '50000000-0000-4000-8000-000000000005'), 'A role changed without set_user_role';
end $$;

-- The promoted facilitator can now annotate; the demoted expert keeps read access only.
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000003', true);
do $$ begin
  assert exists (select 1 from public.recordings), 'Promoted facilitator cannot see recordings';
  perform public.save_annotation_session('70000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000001', 'draft', null, null, '[]');
end $$;
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000004', true);
do $$ begin
  assert (select count(*) = 1 from public.notes), 'Demoted expert lost read access to their own notes';
  assert exists (select 1 from public.recordings), 'Demoted expert can no longer see recordings to score';
  begin
    perform public.save_annotation_session('70000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 'completed', null,
      (select updated_at from public.annotation_sessions where id = '70000000-0000-4000-8000-000000000002'), '[]');
    raise exception 'Expected demoted expert save rejection.';
  exception when serialization_failure or insufficient_privilege then null;
  end;
  delete from public.notes;
  update public.annotation_sessions set status = 'completed';
  assert (select count(*) = 1 from public.notes) and (select status = 'draft' from public.annotation_sessions), 'Demoted expert changed annotations';
end $$;

set local role anon;
do $$ begin
  begin
    perform public.set_user_role('50000000-0000-4000-8000-000000000003', 'admin');
    raise exception 'Expected anonymous execute rejection.';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
