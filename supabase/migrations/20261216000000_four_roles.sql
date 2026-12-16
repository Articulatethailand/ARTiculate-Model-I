-- Four roles: new facilitator, expert facilitator, researcher and admin.
-- Part 1 of 2. Run this file on its own, then 20261216000001_admin_role_management.sql:
-- Postgres cannot use a newly added enum value in the transaction that adds it.

-- Everyone who is a facilitator today becomes an expert facilitator.
alter type public.app_role rename value 'facilitator' to 'expert_facilitator';
alter type public.app_role add value if not exists 'new_facilitator';
alter type public.app_role add value if not exists 'admin';

-- Function bodies are stored as text, so the renamed value must be updated in each.
-- is_facilitator() keeps its name because existing policies call it; it now means
-- "may annotate", which is the expert facilitator role only.
create or replace function public.is_facilitator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid() and role = 'expert_facilitator'
  );
$$;

create or replace function public.assign_recording_to_facilitators()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.recording_assignments (recording_id, facilitator_id)
  select new.id, profile.id
  from public.profiles profile
  where profile.role = 'expert_facilitator'
  on conflict do nothing;

  return new;
end;
$$;

create or replace function public.assign_ready_recordings_to_facilitator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role <> 'expert_facilitator' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.role = new.role then
      return new;
    end if;
  elsif tg_op <> 'INSERT' then
    return new;
  end if;

  insert into public.recording_assignments (recording_id, facilitator_id)
  select recording.id, new.id
  from public.recordings recording
  where recording.video_status = 'ready'
  on conflict do nothing;

  return new;
end;
$$;
