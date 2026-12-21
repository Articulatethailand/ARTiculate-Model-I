-- Personal Model 1 workspaces contain facilitator evidence. Only the published
-- rubric goes into the shared scoring tables. No service key is needed.
create table public.signal_discovery_runs (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (length(id) between 1 and 128),
  revision uuid not null,
  summary jsonb not null,
  payload jsonb not null,
  primary key (owner_id, id),
  check (jsonb_typeof(payload) = 'object' and (payload->>'id') is not distinct from id),
  check (jsonb_typeof(summary) = 'object' and (summary->>'id') is not distinct from id)
);

alter table public.signal_discovery_runs enable row level security;
revoke all on public.signal_discovery_runs from public, anon, authenticated;
grant select, insert, delete on public.signal_discovery_runs to authenticated;
grant update (revision, summary, payload) on public.signal_discovery_runs to authenticated;
create policy own_researcher_runs on public.signal_discovery_runs
  for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_researcher()))
  with check (owner_id = (select auth.uid()) and (select public.is_researcher()));
