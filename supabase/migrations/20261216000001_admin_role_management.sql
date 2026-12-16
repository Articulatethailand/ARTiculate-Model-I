-- Part 2 of 2: run after 20261216000000_four_roles.sql has been applied.

-- New accounts start as new facilitators.
alter table public.profiles alter column role set default 'new_facilitator';

-- Keep the name entered on the sign-up form. The role is never read from sign-up
-- data, so nobody can choose their own role by editing the request.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, nullif(left(trim(new.raw_user_meta_data->>'display_name'), 120), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Admins can see every account so they can change roles.
drop policy if exists profiles_select_self_or_researcher on public.profiles;
drop policy if exists profiles_select_self_researcher_or_admin on public.profiles;
create policy profiles_select_self_researcher_or_admin
on public.profiles for select to authenticated
using (id = auth.uid() or public.is_researcher() or public.is_admin());

-- The only way to change a role. There is no update policy on profiles, so
-- nobody can change a role directly. An admin cannot change their own role,
-- which also means the last admin can never be removed.
create or replace function public.set_user_role(p_user_id uuid, p_role public.app_role)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change roles.' using errcode = '42501';
  end if;
  if p_role is null then
    raise exception 'Choose a role.' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own role. Ask another admin.' using errcode = '42501';
  end if;

  update public.profiles set role = p_role where id = p_user_id returning * into changed;
  if not found then
    raise exception 'That account no longer exists.' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', changed.id, 'role', changed.role);
end;
$$;

revoke execute on function public.set_user_role(uuid, public.app_role) from public, anon;
grant execute on function public.set_user_role(uuid, public.app_role) to authenticated;

-- Only expert facilitators annotate. Someone moved to another role keeps read
-- access to their own sessions but can no longer change them.
drop policy if exists sessions_update_owner on public.annotation_sessions;
create policy sessions_update_owner
on public.annotation_sessions for update to authenticated
using (facilitator_id = auth.uid() and public.is_facilitator())
with check (facilitator_id = auth.uid() and public.is_facilitator());

drop policy if exists sessions_delete_owner on public.annotation_sessions;
create policy sessions_delete_owner
on public.annotation_sessions for delete to authenticated
using (facilitator_id = auth.uid() and public.is_facilitator());

drop policy if exists notes_insert_session_owner on public.notes;
create policy notes_insert_session_owner
on public.notes for insert to authenticated
with check (
  public.is_facilitator()
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);

drop policy if exists notes_update_session_owner on public.notes;
create policy notes_update_session_owner
on public.notes for update to authenticated
using (
  public.is_facilitator()
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
)
with check (
  public.is_facilitator()
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);

drop policy if exists notes_delete_session_owner on public.notes;
create policy notes_delete_session_owner
on public.notes for delete to authenticated
using (
  public.is_facilitator()
  and exists (
    select 1 from public.annotation_sessions session
    where session.id = notes.session_id and session.facilitator_id = auth.uid()
  )
);

-- Make the first admin from the Supabase SQL editor (replace the email):
-- update public.profiles set role = 'admin' where email = 'you@example.com';
