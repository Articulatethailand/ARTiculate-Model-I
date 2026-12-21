-- Run on a disposable migrated database using an administrative connection.
-- The transaction rolls back the two synthetic users and their test run.
begin;
insert into auth.users (id, email) values
  ('11111111-abcd-4000-8000-000000000001','runs-owner@example.test'),
  ('11111111-abcd-4000-8000-000000000002','runs-other@example.test');
update public.profiles set role = 'researcher'
where id in ('11111111-abcd-4000-8000-000000000001','11111111-abcd-4000-8000-000000000002');

set local role authenticated;
set local request.jwt.claim.sub = '11111111-abcd-4000-8000-000000000001';
insert into public.signal_discovery_runs (id, revision, summary, payload)
values ('test-run',gen_random_uuid(),'{"id":"test-run"}','{"id":"test-run","tags":{}}');

set local request.jwt.claim.sub = '11111111-abcd-4000-8000-000000000002';
do $$
begin
  if exists (select from public.signal_discovery_runs where id='test-run') then raise exception 'Another researcher read a private run'; end if;
  update public.signal_discovery_runs set payload='{"id":"test-run"}' where id='test-run';
  if found then raise exception 'Another researcher updated a private run'; end if;
  delete from public.signal_discovery_runs where id='test-run';
  if found then raise exception 'Another researcher deleted a private run'; end if;
  begin
    insert into public.signal_discovery_runs (owner_id,id,revision,summary,payload)
    values ('11111111-abcd-4000-8000-000000000001','fake',gen_random_uuid(),'{"id":"fake"}','{"id":"fake"}');
    raise exception 'Owner spoofing succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
update public.profiles set role='expert_facilitator' where id='11111111-abcd-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '11111111-abcd-4000-8000-000000000001';
do $$
begin
  if exists (select from public.signal_discovery_runs where id='test-run') then raise exception 'Former researcher still has access'; end if;
  begin
    insert into public.signal_discovery_runs (id,revision,summary,payload)
    values ('fake',gen_random_uuid(),'{"id":"fake"}','{"id":"fake"}');
    raise exception 'Facilitator wrote a run';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.profiles set role='researcher' where id='11111111-abcd-4000-8000-000000000001';
set local role authenticated;
do $$
begin
  update public.signal_discovery_runs set revision=gen_random_uuid(), payload='{"id":"test-run","status":"done"}' where id='test-run';
  if not found then raise exception 'Owner could not update'; end if;
  delete from public.signal_discovery_runs where id='test-run' and payload->>'status'='done';
  if not found then raise exception 'Owner could not read or delete'; end if;
end $$;
rollback;
