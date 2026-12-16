-- Run after 20261216000001_admin_role_management.sql.
-- New facilitators score; expert facilitators score and annotate; researchers can
-- also annotate their own sessions (sessions_insert_researcher, Model 2 migration).

-- "Annotates": expert facilitators only.
create or replace function public.is_expert_facilitator()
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

-- "Is a facilitator": new or expert. Existing policies and the scoring functions use
-- this to show ready recordings and videos and to accept rubric scores, so new
-- facilitators can watch and score.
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
    where id = auth.uid() and role in ('new_facilitator', 'expert_facilitator')
  );
$$;

-- Starting an annotation session: expert facilitators (researchers have their own policy).
drop policy if exists sessions_insert_facilitator on public.annotation_sessions;
create policy sessions_insert_facilitator
on public.annotation_sessions for insert to authenticated
with check (
  facilitator_id = auth.uid()
  and public.is_expert_facilitator()
  and exists (
    select 1
    from public.recordings recording
    where recording.id = annotation_sessions.recording_id
      and recording.video_status = 'ready'
  )
);

-- Changing your own sessions and notes: expert facilitators and researchers.
drop policy if exists sessions_update_owner on public.annotation_sessions;
create policy sessions_update_owner
on public.annotation_sessions for update to authenticated
using (facilitator_id = auth.uid() and (public.is_expert_facilitator() or public.is_researcher()))
with check (facilitator_id = auth.uid() and (public.is_expert_facilitator() or public.is_researcher()));

drop policy if exists sessions_delete_owner on public.annotation_sessions;
create policy sessions_delete_owner
on public.annotation_sessions for delete to authenticated
using (facilitator_id = auth.uid() and (public.is_expert_facilitator() or public.is_researcher()));

drop policy if exists notes_insert_session_owner on public.notes;
create policy notes_insert_session_owner
on public.notes for insert to authenticated
with check (
  (public.is_expert_facilitator() or public.is_researcher())
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);

drop policy if exists notes_update_session_owner on public.notes;
create policy notes_update_session_owner
on public.notes for update to authenticated
using (
  (public.is_expert_facilitator() or public.is_researcher())
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
)
with check (
  (public.is_expert_facilitator() or public.is_researcher())
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);

drop policy if exists notes_delete_session_owner on public.notes;
create policy notes_delete_session_owner
on public.notes for delete to authenticated
using (
  (public.is_expert_facilitator() or public.is_researcher())
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);
