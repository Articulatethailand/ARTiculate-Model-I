-- Make ready recordings available to the current facilitator team.
-- This keeps the current small-team workflow simple: a researcher adds a
-- recording once, and every approved facilitator can annotate it.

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
  where profile.role = 'facilitator'
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists recordings_assign_facilitators on public.recordings;

create trigger recordings_assign_facilitators
after insert on public.recordings
for each row execute function public.assign_recording_to_facilitators();

create or replace function public.assign_ready_recordings_to_facilitator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role <> 'facilitator' then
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

drop trigger if exists profiles_assign_ready_recordings on public.profiles;

create trigger profiles_assign_ready_recordings
after insert or update of role on public.profiles
for each row execute function public.assign_ready_recordings_to_facilitator();

-- Backfill recordings that were added before this migration.
insert into public.recording_assignments (recording_id, facilitator_id)
select recording.id, profile.id
from public.recordings recording
cross join public.profiles profile
where recording.video_status = 'ready'
  and profile.role = 'facilitator'
on conflict do nothing;
