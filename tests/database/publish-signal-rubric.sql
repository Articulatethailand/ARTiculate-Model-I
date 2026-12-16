-- Run as database owner on a disposable LOCAL Supabase database after all migrations.
-- Synthetic data is rolled back at the end.
begin;
set local plpgsql.check_asserts = on;
do $$ begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'Rubric tests require a disposable local database.';
  end if;
end $$;

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000041', 'rubric-facilitator@example.test'),
  ('10000000-0000-4000-8000-000000000042', 'rubric-researcher@example.test');
update public.profiles set role = 'researcher' where id = '10000000-0000-4000-8000-000000000042';

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000041', true);
do $$ declare rejected boolean := false; begin
  begin
    perform public.publish_signal_rubric('{"name":"Communication signals","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1}]}');
  exception when raise_exception then
    if sqlerrm <> 'Researcher access required' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Facilitators must not publish a signal selection';
  rejected := false;
  begin
    perform public.import_scoring_rubric('{"name":"Communication signals","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1}]}');
  exception when raise_exception then
    if sqlerrm <> 'Researcher access required' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'The general importer must not bypass signal publishing permissions';
  rejected := false;
  begin
    perform public.import_scoring_rubric('{"name":"rubric_abcdef12_2026-12-16","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1}]}');
  exception when raise_exception then
    if sqlerrm <> 'Researcher access required' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'The general importer must not bypass the new signal name guard';
end $$;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000042', true);
do $$ declare first_id uuid; second_id uuid; rejected boolean := false; begin
  first_id := public.publish_signal_rubric('{"name":"Communication signals","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1,"category":"Listening"}]}');
  second_id := public.publish_signal_rubric('{"name":"Communication signals","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1,"category":"Listening"}]}');
  assert first_id = second_id, 'Retry should return the existing immutable rubric';
  assert (select count(*) = 1 from public.scoring_rubrics where id = first_id);
  assert (select components->0->>'category' = 'Listening' from public.scoring_rubrics where id = first_id);
  second_id := public.publish_signal_rubric('{"name":"rubric_abcdef12_2026-12-16","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Asks a question","max":1,"category":"Listening"}]}');
  assert first_id = second_id, 'A new-style retry must reuse an existing legacy rubric';
  second_id := public.publish_signal_rubric('{"name":"rubric_sample_abcdef12_2026-12-16","version":"m1-test-1123456789abcdef01234567","components":[{"id":"SIG-2","label":"Listens","max":1}]}');
  assert (select name = 'rubric_sample_abcdef12_2026-12-16' from public.scoring_rubrics where id = second_id);
  begin
    perform public.publish_signal_rubric('{"name":"Communication signals","version":"m1-test-0123456789abcdef01234567","components":[{"id":"SIG-1","label":"Changed","max":1}]}');
  exception when raise_exception then
    if sqlerrm <> 'Rubric version already exists with different components' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Existing versions must not be overwritten';
  rejected := false;
  begin
    perform public.publish_signal_rubric('{"name":"Communication signals","version":"m1-test-1123456789abcdef01234567","components":[{"id":"SIG-1","label":"Invalid maximum","max":5}]}');
  exception when raise_exception then
    if sqlerrm <> 'Signal rubrics require binary components' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Signal rubrics must be binary';
end $$;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000041', true);
do $$ begin
  assert (select count(*) = 1 from public.scoring_rubrics where version = 'm1-test-0123456789abcdef01234567'), 'Facilitators must be able to read published rubrics';
end $$;
set local role anon;
do $$ declare rejected boolean := false; begin
  begin perform public.publish_signal_rubric('{}'); exception when insufficient_privilege then rejected := true; end;
  assert rejected, 'Anonymous users must not publish rubrics';
end $$;
rollback;
