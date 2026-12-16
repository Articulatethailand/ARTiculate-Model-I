-- Researcher decisions for the saved evaluation version.
begin;
set local lock_timeout = '5s';
create table public.model2_review_decisions (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.rubric_assessments(id),
  evaluation_created_at timestamptz not null,
  decision text not null check(decision in ('pending','credible','not_credible')),
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null default now()
);
create index model2_review_version_idx on public.model2_review_decisions
  (assessment_id,evaluation_created_at,reviewed_at desc);
alter table public.model2_review_decisions enable row level security;
revoke all on public.model2_review_decisions from public,anon,authenticated;
grant select on public.model2_review_decisions to authenticated;
create policy review_read on public.model2_review_decisions for select to authenticated using(public.is_researcher());

create function public.record_model2_review(p_assessment uuid,p_version timestamptz,
  p_decision text,p_expected uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare rub uuid; u public.model2_usage%rowtype; latest public.model2_review_decisions%rowtype;
begin
  if not coalesce(public.is_researcher(),false) or auth.uid() is null then
    raise exception 'Researcher access required';
  end if;
  if p_decision is null or p_decision not in ('pending','credible','not_credible') then
    raise exception 'Invalid decision';
  end if;
  select rubric_id into rub from public.rubric_assessments where id=p_assessment;
  if not found then raise exception 'Unknown assessment'; end if;
  perform 1 from public.scoring_rubrics where id=rub for update;
  select * into u from public.model2_usage where assessment_id=p_assessment for update;
  if not found or u.kind<>'evaluation' or u.created_at is distinct from p_version then
    raise exception 'Evaluation changed. Refresh assessments';
  end if;
  select * into latest from public.model2_review_decisions
    where assessment_id=p_assessment and evaluation_created_at=p_version
    order by reviewed_at desc,id desc limit 1;
  if latest.id is distinct from p_expected then raise exception 'Decision changed. Refresh assessments'; end if;
  if coalesce(latest.decision,'pending')=p_decision then return 0; end if;
  insert into public.model2_review_decisions(assessment_id,evaluation_created_at,decision,reviewed_by,reviewed_at)
    values(p_assessment,p_version,p_decision,auth.uid(),
      greatest(clock_timestamp(),coalesce(latest.reviewed_at+interval '1 microsecond',clock_timestamp())));
  return 1;
end $$;
revoke all on function public.record_model2_review(uuid,timestamptz,text,uuid) from public,anon,authenticated;
grant execute on function public.record_model2_review(uuid,timestamptz,text,uuid) to authenticated;
commit;
