-- Optional researcher feature lists are immutable so saved runs remain traceable.
create table public.signal_discovery_contexts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  features jsonb not null check (jsonb_typeof(features) = 'array' and jsonb_array_length(features) between 1 and 999),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.signal_discovery_contexts enable row level security;
revoke all on public.signal_discovery_contexts from public, anon, authenticated;
grant select on public.signal_discovery_contexts to authenticated;
create policy signal_contexts_researcher_read on public.signal_discovery_contexts
  for select to authenticated using (public.is_researcher());

create function public.save_signal_discovery_context(p_name text, p_features jsonb)
returns public.signal_discovery_contexts
language plpgsql security definer set search_path = public as $$
declare
  entry jsonb;
  feature_index integer := 0;
  saved public.signal_discovery_contexts;
begin
  if not public.is_researcher() then raise exception 'Only researchers can save contexts'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120
      or jsonb_typeof(p_features) is distinct from 'array'
      or jsonb_array_length(p_features) not between 1 and 999 then
    raise exception 'Invalid context';
  end if;
  for entry in select value from jsonb_array_elements(p_features) loop
    feature_index := feature_index + 1;
    if jsonb_typeof(entry) is distinct from 'object'
      or entry->>'id' is distinct from 'F' || lpad(feature_index::text, 3, '0')
      or coalesce(length(btrim(entry->>'category')), 0) not between 1 and 1000
      or coalesce(length(btrim(entry->>'name')), 0) not between 1 and 1000
      or coalesce(length(btrim(entry->>'behaviour')), 0) not between 1 and 1000
      or coalesce(length(entry->>'example'), 0) > 1000 then
      raise exception 'Invalid feature %', feature_index;
    end if;
  end loop;
  insert into public.signal_discovery_contexts(name, features, created_by)
  values (btrim(p_name), p_features, auth.uid()) returning * into saved;
  return saved;
end;
$$;
revoke all on function public.save_signal_discovery_context(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_signal_discovery_context(text, jsonb) to authenticated;
