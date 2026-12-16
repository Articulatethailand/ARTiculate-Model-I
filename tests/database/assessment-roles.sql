-- Run only on a disposable local Supabase database after all migrations.
begin;
set local plpgsql.check_asserts = on;
do $$ begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'Assessment role tests require a disposable local database.';
  end if;
end $$;

insert into auth.users (id,email,raw_user_meta_data) values
  ('51000000-0000-4000-8000-000000000001','assessment-expert1@example.test','{}'),
  ('51000000-0000-4000-8000-000000000002','assessment-expert2@example.test','{}'),
  ('51000000-0000-4000-8000-000000000003','assessment-new@example.test','{}'),
  ('51000000-0000-4000-8000-000000000004','assessment-researcher@example.test','{}');
update public.profiles set role='expert_facilitator' where id in ('51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002');
update public.profiles set role='researcher' where id='51000000-0000-4000-8000-000000000004';
insert into public.recordings(id,recording_code,video_status) values ('61000000-0000-4000-8000-000000000001','SYNTHETIC-ASSESSMENT-ROLE','ready');
insert into public.scoring_rubrics(id,name,version,components,created_by) values
  ('71000000-0000-4000-8000-000000000001','Synthetic role rubric','1','[{"id":"S1","label":"Observed","max":1}]','51000000-0000-4000-8000-000000000004');

set local role authenticated;
select set_config('request.jwt.claim.sub','51000000-0000-4000-8000-000000000001',true);
select public.submit_rubric_assessment('61000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001','{"S1":1}');
select set_config('request.jwt.claim.sub','51000000-0000-4000-8000-000000000002',true);
select public.submit_rubric_assessment('61000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001','{"S1":0}');
select set_config('request.jwt.claim.sub','51000000-0000-4000-8000-000000000003',true);
select public.submit_rubric_assessment('61000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001','{"S1":1}');

-- A subsequent promotion must not rewrite the previously submitted score type.
reset role;
update public.profiles set role='expert_facilitator' where id='51000000-0000-4000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','51000000-0000-4000-8000-000000000004',true);
do $$
declare experts uuid[]; newcomer uuid; rejected boolean := false;
begin
  select array_agg(id order by id) into experts from public.rubric_assessments
    where facilitator_id in ('51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002') and assessment_type='expert' and type_source='at_submission';
  select id into newcomer from public.rubric_assessments where facilitator_id='51000000-0000-4000-8000-000000000003' and assessment_type='new' and type_source='at_submission';
  assert cardinality(experts)=2 and newcomer is not null, 'Submitted type must reflect the role at submission';
  begin
    perform public.record_model2_usage(array[experts[1]],'evaluation');
  exception when raise_exception then
    if sqlerrm <> 'Assessment type does not match the requested use' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Expert score must not be evaluated as a new facilitator';
  rejected := false;
  begin
    perform public.record_model2_usage(array[newcomer],'benchmark');
  exception when raise_exception then
    if sqlerrm <> 'Assessment type does not match the requested use' then raise; end if;
    rejected := true;
  end;
  assert rejected, 'New facilitator score must not be added as an expert benchmark';
  assert public.record_model2_usage(experts,'benchmark')=2;
  assert public.record_model2_usage(array[newcomer],'evaluation')=1;
end $$;
rollback;
