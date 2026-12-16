-- Capture each scorer's role when the immutable assessment is submitted.
alter table public.rubric_assessments
  add column assessment_type text,
  add column type_source text;

-- Existing usage is the only saved historical classification. For unused older
-- submissions the account's current role is the best available indication;
-- mark it as such rather than claiming it was recorded at submission time.
update public.rubric_assessments a
set assessment_type = coalesce(
      (select case u.kind when 'benchmark' then 'expert' when 'evaluation' then 'new' end
       from public.model2_usage u where u.assessment_id = a.id),
      (select case p.role::text when 'expert_facilitator' then 'expert'
                 when 'new_facilitator' then 'new' when 'researcher' then 'researcher' else 'unknown' end
       from public.profiles p where p.id = a.facilitator_id),
      'unknown'),
    type_source = case when exists(select 1 from public.model2_usage u where u.assessment_id = a.id)
      then 'existing_usage' else 'current_role' end;

alter table public.rubric_assessments
  alter column assessment_type set not null,
  alter column type_source set not null,
  add constraint rubric_assessment_type_check check (assessment_type in ('expert', 'new', 'researcher', 'unknown')),
  add constraint rubric_assessment_type_source_check check (type_source in ('at_submission', 'existing_usage', 'current_role'));

create function public.capture_assessment_type() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare scorer_role text;
begin
  if auth.uid() is null or new.facilitator_id is distinct from auth.uid() then
    raise exception 'Assessment scorer does not match the signed-in account';
  end if;
  -- Serialize with a concurrent role update until this submission commits.
  select p.role::text into scorer_role from public.profiles p where p.id = auth.uid() for share;
  new.assessment_type := case scorer_role when 'expert_facilitator' then 'expert'
    when 'new_facilitator' then 'new' when 'researcher' then 'researcher' else 'unknown' end;
  new.type_source := 'at_submission';
  return new;
end $$;
revoke all on function public.capture_assessment_type() from public, anon, authenticated;
create trigger capture_assessment_type before insert on public.rubric_assessments
for each row execute function public.capture_assessment_type();

-- Researchers choose which assessments to use, but cannot change their type.
create or replace function public.record_model2_usage(p_ids uuid[],p_kind text) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare rec uuid; rub uuid; aid uuid; refs uuid[]:='{}'; n integer;
begin
  if not public.is_researcher() then raise exception 'Researcher access required'; end if;
  if p_kind is null or p_kind not in ('benchmark','evaluation') or coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>200 then raise exception 'Invalid selection'; end if;
  select recording_id,rubric_id into rec,rub from public.rubric_assessments where id=p_ids[1];
  if rec is null then raise exception 'Unknown assessment'; end if;
  perform 1 from public.scoring_rubrics where id=rub for update;
  select count(*) into n from public.rubric_assessments where id=any(p_ids) and recording_id=rec and rubric_id=rub;
  if n<>cardinality(p_ids) then raise exception 'Select unique assessments for one video and rubric'; end if;
  if exists(select 1 from public.model2_usage where assessment_id=any(p_ids)) then raise exception 'Assessment already used'; end if;
  if exists(select 1 from public.rubric_assessments where id=any(p_ids)
    and assessment_type <> case when p_kind='benchmark' then 'expert' else 'new' end) then
    raise exception 'Assessment type does not match the requested use';
  end if;
  if p_kind='evaluation' then
    select coalesce(array_agg(a.id order by a.id),'{}') into refs from public.rubric_assessments a join public.model2_usage u on u.assessment_id=a.id where a.recording_id=rec and a.rubric_id=rub and u.kind='benchmark';
    if cardinality(refs)<2 then raise exception 'At least two independent expert assessments are required'; end if;
    if exists(select 1 from public.rubric_assessments a join public.rubric_assessments b on a.facilitator_id=b.facilitator_id where a.id=any(p_ids) and b.id=any(refs)) then raise exception 'Assessment cannot be its own reference'; end if;
  end if;
  foreach aid in array p_ids loop
    insert into public.model2_usage(assessment_id,kind,expert_ids,created_by) values(aid,p_kind,refs,auth.uid());
  end loop;
  return n;
end $$;
