-- Delete assessments submitted BEFORE the PR #20 merge on 16 Dec 2026,
-- 14:03:51 Bangkok time (UTC+07:00), for ALL accounts and all rubrics,
-- including scores submitted by researcher accounts.
-- First run preview_old_assessments.sql and inspect its rows.
-- Nothing is removed with perform_delete := false. To perform deletion,
-- change ONLY that setting to true, then run this complete script.
--
-- The associated Model 2 usage entries for targeted scores are also deleted.
-- If a later assessment depends on an old expert score, the script stops
-- without deleting anything so that the later evaluation is not corrupted.
-- Recordings, rubrics, accounts and annotation notes are not deleted.

do $$
declare
  cutoff constant timestamptz := '2026-12-16T14:03:51+07:00';
  perform_delete boolean := false;
  target_ids uuid[];
  target_count integer;
  usage_count integer;
  external_reference_count integer;
  deleted_usage integer;
  deleted_assessments integer;
begin
  -- The actual deletion serializes against submissions and Model 2 usage.
  -- A preview does not block them.
  if perform_delete then
    lock table public.rubric_assessments in share row exclusive mode;
    lock table public.model2_usage in share row exclusive mode;
  end if;

  select coalesce(array_agg(a.id order by a.id), '{}'::uuid[])
  into target_ids from public.rubric_assessments a where a.created_at < cutoff;
  target_count := cardinality(target_ids);
  select count(*) into usage_count from public.model2_usage u where u.assessment_id = any(target_ids);
  select count(*) into external_reference_count from public.model2_usage u
    where not (u.assessment_id = any(target_ids)) and u.expert_ids && target_ids;

  raise notice 'Matching assessments: %. Associated Model 2 usage entries: %. Later assessments referencing these experts: %.',
    target_count, usage_count, external_reference_count;
  if external_reference_count > 0 then
    raise exception 'Nothing deleted: later assessments reference these expert scores. Review those evaluations before cleanup.';
  end if;
  if not perform_delete then
    raise notice 'Preview only: no data was deleted. Inspect the preview query before enabling deletion.';
    return;
  end if;

  delete from public.model2_usage where assessment_id = any(target_ids);
  get diagnostics deleted_usage = row_count;
  delete from public.rubric_assessments where id = any(target_ids);
  get diagnostics deleted_assessments = row_count;
  raise notice 'Deleted % assessments and % associated Model 2 usage entries.', deleted_assessments, deleted_usage;
end $$;
