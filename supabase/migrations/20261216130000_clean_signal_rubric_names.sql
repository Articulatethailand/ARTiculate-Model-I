-- Support readable Model 1 rubric names while retaining already published rubrics.
-- Apply after 20261216120000_publish_signal_rubric.sql.
create or replace function public.guard_signal_rubric_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.name in ('Communication signals', 'Communication signals (sample)')
      or new.name ~ '^rubric_(sample_)?[0-9a-f]{8}_[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     and new.version like 'm1-%' and not public.is_researcher() then
    raise exception 'Researcher access required';
  end if;
  return new;
end $$;

create or replace function public.publish_signal_rubric(p_rubric jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  component jsonb;
  rubric_name text := p_rubric->>'name';
  rubric_version text := p_rubric->>'version';
  legacy_name text;
  legacy_id uuid;
  legacy_components jsonb;
begin
  if not public.is_researcher() then raise exception 'Researcher access required'; end if;
  if not (coalesce(rubric_name, '') in ('Communication signals', 'Communication signals (sample)')
      or coalesce(rubric_name, '') ~ '^rubric_(sample_)?[0-9a-f]{8}_[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     or coalesce(rubric_version, '') !~ '^m1-[a-zA-Z0-9_-]{1,40}-[0-9a-f]{24}$'
     or jsonb_typeof(p_rubric->'components') is distinct from 'array' then
    raise exception 'Invalid signal rubric';
  end if;
  for component in select value from jsonb_array_elements(p_rubric->'components') loop
    if component->'max' is distinct from '1'::jsonb then raise exception 'Signal rubrics require binary components'; end if;
  end loop;

  -- A retry after an earlier save must reuse its old ID and historical scores.
  if left(rubric_name, 7) = 'rubric_' then
    legacy_name := case when left(rubric_name, 14) = 'rubric_sample_'
      then 'Communication signals (sample)' else 'Communication signals' end;
    select id, components into legacy_id, legacy_components from public.scoring_rubrics
      where name = legacy_name and version = rubric_version;
    if legacy_id is not null then
      if legacy_components is distinct from p_rubric->'components' then
        raise exception 'Rubric version already exists with different components';
      end if;
      return legacy_id;
    end if;
  end if;
  return public.import_scoring_rubric(p_rubric);
end $$;
