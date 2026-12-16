-- Immutable submissions and usage, using the existing two application roles.
create table public.scoring_rubrics (
  id uuid primary key default gen_random_uuid(),
  name text not null, version text not null, components jsonb not null,
  created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  unique(name,version)
);
create table public.rubric_assessments (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.recordings(id),
  facilitator_id uuid not null references public.profiles(id),
  rubric_id uuid not null references public.scoring_rubrics(id),
  scores jsonb not null, total_score numeric not null, max_score numeric not null,
  created_at timestamptz not null default now(),
  unique(recording_id,facilitator_id,rubric_id)
);
create index rubric_assessments_recording_idx on public.rubric_assessments(recording_id,rubric_id);
create table public.model2_usage (
  assessment_id uuid primary key references public.rubric_assessments(id),
  kind text not null check(kind in ('benchmark','evaluation')),
  expert_ids uuid[] not null default '{}',
  created_by uuid not null references public.profiles(id), created_at timestamptz not null default now()
);
alter table public.scoring_rubrics enable row level security;
alter table public.rubric_assessments enable row level security;
alter table public.model2_usage enable row level security;
revoke all on public.scoring_rubrics,public.rubric_assessments,public.model2_usage from public,anon,authenticated;
grant select on public.scoring_rubrics,public.rubric_assessments,public.model2_usage to authenticated;
create policy rubric_read on public.scoring_rubrics for select to authenticated using(public.is_facilitator() or public.is_researcher());
create policy score_read on public.rubric_assessments for select to authenticated using(facilitator_id=auth.uid() or public.is_researcher());
create policy usage_read on public.model2_usage for select to authenticated using(public.is_researcher());

create function public.import_scoring_rubric(p_rubric jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare nm text:=btrim(p_rubric->>'name'); ver text:=btrim(p_rubric->>'version'); cs jsonb:=p_rubric->'components'; c jsonb; rid uuid; stored jsonb;
begin
  if not (public.is_facilitator() or public.is_researcher()) then raise exception 'Account not approved'; end if;
  if nm is null or nm='' or length(nm)>200 or ver is null or ver='' or length(ver)>80 or jsonb_typeof(cs) is distinct from 'array' then raise exception 'Invalid rubric'; end if;
  if jsonb_array_length(cs) not between 1 and 200 then raise exception 'Invalid component count'; end if;
  for c in select value from jsonb_array_elements(cs) loop
    if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c->'id') is distinct from 'string' or jsonb_typeof(c->'label') is distinct from 'string' or length(btrim(c->>'id')) not between 1 and 100 or length(btrim(c->>'label')) not between 1 and 500 or jsonb_typeof(c->'max') is distinct from 'number' then raise exception 'Invalid component'; end if;
    if (c->>'max')::numeric not between 1 and 1000 or trunc((c->>'max')::numeric)<>(c->>'max')::numeric then raise exception 'Invalid component maximum'; end if;
  end loop;
  if (select count(distinct c2->>'id') from jsonb_array_elements(cs) c2)<>jsonb_array_length(cs) then raise exception 'Duplicate component ID'; end if;
  insert into public.scoring_rubrics(name,version,components,created_by) values(nm,ver,cs,auth.uid()) on conflict(name,version) do nothing returning id into rid;
  if rid is null then
    select id,components into rid,stored from public.scoring_rubrics where name=nm and version=ver;
    if stored is distinct from cs then raise exception 'Rubric version already exists with different components'; end if;
  end if;
  return rid;
end $$;

create function public.submit_rubric_assessment(p_recording uuid,p_rubric uuid,p_scores jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare cs jsonb; c jsonb; v jsonb; n numeric; tot numeric:=0; mx numeric:=0; aid uuid;
begin
  if not (public.is_facilitator() or public.is_researcher()) then raise exception 'Account not approved'; end if;
  if not exists(select 1 from public.recordings where id=p_recording and video_status='ready') then raise exception 'Recording unavailable'; end if;
  select components into cs from public.scoring_rubrics where id=p_rubric;
  if cs is null or jsonb_typeof(p_scores) is distinct from 'object' then raise exception 'Invalid rubric or scores'; end if;
  if (select count(*) from jsonb_object_keys(p_scores))<>jsonb_array_length(cs) then raise exception 'Score every component'; end if;
  for c in select value from jsonb_array_elements(cs) loop
    v:=p_scores->(c->>'id');
    if jsonb_typeof(v) is distinct from 'number' then raise exception 'Invalid component score'; end if;
    n:=(v#>>'{}')::numeric;
    if n<0 or n>(c->>'max')::numeric or trunc(n)<>n then raise exception 'Invalid component score'; end if;
    tot:=tot+n; mx:=mx+(c->>'max')::numeric;
  end loop;
  insert into public.rubric_assessments(recording_id,facilitator_id,rubric_id,scores,total_score,max_score) values(p_recording,auth.uid(),p_rubric,p_scores,tot,mx) returning id into aid;
  return aid;
end $$;

-- One atomic batch, same video/rubric. The rubric lock serialises concurrent batches.
-- Evaluation stores the exact immutable expert set available at evaluation time.
create function public.record_model2_usage(p_ids uuid[],p_kind text) returns integer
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
revoke all on function public.import_scoring_rubric(jsonb),public.submit_rubric_assessment(uuid,uuid,jsonb),public.record_model2_usage(uuid[],text) from public,anon,authenticated;
grant execute on function public.import_scoring_rubric(jsonb),public.submit_rubric_assessment(uuid,uuid,jsonb),public.record_model2_usage(uuid[],text) to authenticated;
-- Researchers can also use the existing annotation workspace, for their own sessions only.
create policy sessions_insert_researcher on public.annotation_sessions for insert to authenticated
with check(facilitator_id=auth.uid() and public.is_researcher() and exists(select 1 from public.recordings r where r.id=recording_id and r.video_status='ready'));
