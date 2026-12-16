-- Every facilitator can review and annotate every ready recording.
-- recording_assignments remains available for compatibility, but it is no
-- longer the access gate for facilitator playback or annotation sessions.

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
    where id = auth.uid() and role = 'facilitator'
  );
$$;

drop policy if exists recordings_select_assigned_or_researcher on public.recordings;
drop policy if exists recordings_select_facilitator_or_researcher on public.recordings;

create policy recordings_select_facilitator_or_researcher
on public.recordings for select to authenticated
using (
  public.is_researcher()
  or (public.is_facilitator() and video_status = 'ready')
);

drop policy if exists sessions_insert_assigned_facilitator on public.annotation_sessions;
drop policy if exists sessions_insert_facilitator on public.annotation_sessions;

create policy sessions_insert_facilitator
on public.annotation_sessions for insert to authenticated
with check (
  facilitator_id = auth.uid()
  and public.is_facilitator()
  and exists (
    select 1
    from public.recordings recording
    where recording.id = annotation_sessions.recording_id
      and recording.video_status = 'ready'
  )
);

drop policy if exists video_objects_select_researcher_or_assigned on storage.objects;
drop policy if exists video_objects_select_researcher_or_facilitator on storage.objects;

create policy video_objects_select_researcher_or_facilitator
on storage.objects for select to authenticated
using (
  bucket_id = 'trusted-advisor-videos'
  and (
    public.is_researcher()
    or (
      public.is_facilitator()
      and exists (
        select 1
        from public.recordings recording
        where recording.storage_path = storage.objects.name
          and recording.video_status = 'ready'
      )
    )
  )
);
