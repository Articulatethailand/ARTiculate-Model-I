-- Run after the existing role migrations, including on projects where they
-- have already been applied. All role changes use the same transaction lock.
create or replace function public.set_user_role(p_user_id uuid, p_role public.app_role)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed public.profiles%rowtype;
begin
  -- Fixed application-specific keys (ARTI / ROLE). Acquire before checking
  -- the caller: a waiting admin may have been demoted by the preceding call.
  perform pg_catalog.pg_advisory_xact_lock(1095914569, 1380928581);

  -- Lock the caller's current profile as well. A stale REPEATABLE READ
  -- transaction must fail with a serialization error instead of authorizing
  -- a demoted admin from its old snapshot.
  perform 1 from public.profiles
  where id = auth.uid() and role = 'admin'
  for update;
  if not found then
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
