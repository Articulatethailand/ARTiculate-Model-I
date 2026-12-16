-- Read-only preview: all assessments submitted before PR #20 was merged.
-- Cutoff: 16 Dec 2026, 14:03:51 Bangkok time (UTC+07:00).
-- A score submitted before a code commit is not necessarily test data.
with parameters as (
  select '2026-12-16T14:03:51+07:00'::timestamptz as cutoff
)
select
  a.id as assessment_id,
  r.recording_code,
  sr.name as rubric_name,
  sr.version as rubric_version,
  a.facilitator_id,
  profile.role as current_account_role,
  a.total_score,
  a.max_score,
  a.created_at,
  u.kind as model2_usage,
  (select count(*) from public.model2_usage dependent where a.id = any(dependent.expert_ids)) as evaluations_using_as_expert,
  (select count(*) from public.model2_usage dependent
    join public.rubric_assessments later on later.id = dependent.assessment_id
    where a.id = any(dependent.expert_ids) and later.created_at >= p.cutoff) as later_evaluations_using_as_expert
from public.rubric_assessments a
join public.recordings r on r.id = a.recording_id
join public.scoring_rubrics sr on sr.id = a.rubric_id
join public.profiles profile on profile.id = a.facilitator_id
left join public.model2_usage u on u.assessment_id = a.id
cross join parameters p
where a.created_at < p.cutoff
order by a.created_at, a.id;
