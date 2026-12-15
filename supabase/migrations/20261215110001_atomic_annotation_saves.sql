-- Save session metadata and the complete note set in one transaction.
-- SECURITY INVOKER keeps the caller's existing row-level access policies.
create or replace function public.save_annotation_session(
  p_session_id uuid,
  p_recording_id uuid,
  p_status public.session_status,
  p_video_filename text,
  p_expected_updated_at timestamptz,
  p_notes jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_session public.annotation_sessions%rowtype;
  written_notes integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_notes is null or jsonb_typeof(p_notes) <> 'array' then
    raise exception 'Notes must be an array.' using errcode = '22023';
  end if;

  if p_expected_updated_at is null then
    -- A concurrent first save must not overwrite an already-created session.
    insert into public.annotation_sessions (id, recording_id, facilitator_id, status, video_filename)
    values (p_session_id, p_recording_id, auth.uid(), p_status, p_video_filename)
    on conflict (recording_id, facilitator_id) do nothing
    returning * into saved_session;

    if not found then
      raise exception 'This session changed in another browser.' using errcode = '40001';
    end if;
  else
    -- Lock before comparing the revision, so two saves cannot both pass.
    select * into saved_session
    from public.annotation_sessions
    where id = p_session_id and facilitator_id = auth.uid()
    for update;

    if not found or saved_session.updated_at <> p_expected_updated_at then
      raise exception 'This session changed in another browser.' using errcode = '40001';
    end if;
    if saved_session.recording_id <> p_recording_id then
      raise exception 'The recording for this session cannot change.' using errcode = '42501';
    end if;

    update public.annotation_sessions
    set status = p_status, video_filename = p_video_filename
    where id = saved_session.id
    returning * into saved_session;
  end if;

  delete from public.notes existing
  where existing.session_id = saved_session.id
    and not exists (
      select 1 from jsonb_to_recordset(p_notes) as incoming(id uuid)
      where incoming.id = existing.id
    );

  insert into public.notes (id, session_id, timestamp_seconds, note_text)
  select incoming.id, saved_session.id, incoming.timestamp_seconds, incoming.note_text
  from jsonb_to_recordset(p_notes) as incoming(id uuid, timestamp_seconds numeric, note_text text)
  on conflict (id) do update
    set timestamp_seconds = excluded.timestamp_seconds, note_text = excluded.note_text
    where public.notes.session_id = excluded.session_id;

  get diagnostics written_notes = row_count;
  if written_notes <> jsonb_array_length(p_notes) then
    raise exception 'A note belongs to another session.' using errcode = '22023';
  end if;

  return jsonb_build_object('id', saved_session.id, 'created_at', saved_session.created_at, 'updated_at', saved_session.updated_at);
end;
$$;

revoke execute on function public.save_annotation_session(uuid, uuid, public.session_status, text, timestamptz, jsonb) from public, anon;
grant execute on function public.save_annotation_session(uuid, uuid, public.session_status, text, timestamptz, jsonb) to authenticated;
