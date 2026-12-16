-- Make confirmed Model 1 selections available to the existing Model 2 rubric workflow.
-- The existing rubric importer provides validation, immutability and idempotent retries.
-- Reserve generated signal versions even when the older general import RPC is called.
create function public.guard_signal_rubric_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.name in ('Communication signals', 'Communication signals (sample)')
     and new.version like 'm1-%' and not public.is_researcher() then
    raise exception 'Researcher access required';
  end if;
  return new;
end $$;
revoke all on function public.guard_signal_rubric_insert() from public, anon, authenticated;
create trigger guard_signal_rubric_insert before insert on public.scoring_rubrics
for each row execute function public.guard_signal_rubric_insert();

create function public.publish_signal_rubric(p_rubric jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare component jsonb;
begin
  if not public.is_researcher() then raise exception 'Researcher access required'; end if;
  if p_rubric->>'name' not in ('Communication signals', 'Communication signals (sample)')
     or coalesce(p_rubric->>'version', '') !~ '^m1-[a-zA-Z0-9_-]{1,40}-[0-9a-f]{24}$'
     or jsonb_typeof(p_rubric->'components') is distinct from 'array' then
    raise exception 'Invalid signal rubric';
  end if;
  for component in select value from jsonb_array_elements(p_rubric->'components') loop
    if component->'max' is distinct from '1'::jsonb then raise exception 'Signal rubrics require binary components'; end if;
  end loop;
  return public.import_scoring_rubric(p_rubric);
end $$;
revoke all on function public.publish_signal_rubric(jsonb) from public, anon, authenticated;
grant execute on function public.publish_signal_rubric(jsonb) to authenticated;
