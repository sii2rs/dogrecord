create extension if not exists pgcrypto with schema extensions;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor')),
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table public.household_state (
  household_id uuid primary key references public.households(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  email text not null,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz
);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_state enable row level security;
alter table public.household_invites enable row level security;

grant select on public.household_state to authenticated;
revoke all on public.households, public.household_members, public.household_invites from anon, authenticated;
revoke insert, update, delete on public.household_state from anon, authenticated;

create or replace function public.is_household_member(p_household_id text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.household_members member
    where member.household_id::text = p_household_id
      and member.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_household_member(text) from public, anon;
grant execute on function public.is_household_member(text) to authenticated;

create policy "Members can read shared state"
  on public.household_state for select to authenticated
  using (public.is_household_member(household_state.household_id::text));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dog-photos', 'dog-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Household members can read shared photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'dog-photos' and public.is_household_member(split_part(name, '/', 1)));

create policy "Household members can add shared photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'dog-photos' and public.is_household_member(split_part(name, '/', 1)));

create policy "Household members can delete shared photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'dog-photos' and public.is_household_member(split_part(name, '/', 1)));

create or replace function public.create_household(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_household_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if length(btrim(p_name)) not between 1 and 80 then
    raise exception 'Household name must be between 1 and 80 characters';
  end if;
  if exists (select 1 from public.household_members where user_id = auth.uid()) then
    raise exception 'This account already belongs to a shared household';
  end if;

  insert into public.households (name) values (btrim(p_name))
  returning id into new_household_id;
  insert into public.household_members (household_id, user_id, role)
  values (new_household_id, auth.uid(), 'owner');
  insert into public.household_state (household_id, data)
  values (
    new_household_id,
    '{"version":1,"profile":null,"weights":[],"events":[],"diaries":[],"notifications":[],"notified":[]}'::jsonb
  );

  return new_household_id;
end;
$$;

create or replace function public.get_my_household()
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  select jsonb_build_object(
    'id', household.id,
    'name', household.name,
    'role', member.role,
    'version', shared.version,
    'data', shared.data
  )
  from public.household_members member
  join public.households household on household.id = member.household_id
  join public.household_state shared on shared.household_id = household.id
  where member.user_id = (select auth.uid())
  limit 1;
$$;

create or replace function public.save_household_data(
  p_household_id uuid,
  p_data jsonb,
  p_expected_version integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_version integer;
  current_data jsonb;
  member_role text;
  deleted_count integer;
begin
  select role into member_role
  from public.household_members
  where household_id = p_household_id and user_id = auth.uid();
  if auth.uid() is null or member_role is null then
    raise exception 'Not a member of this household';
  end if;
  if jsonb_typeof(p_data) <> 'object' or (p_data->>'version') <> '1' then
    raise exception 'Invalid shared data';
  end if;
  select data into current_data
  from public.household_state
  where household_id = p_household_id;
  if member_role = 'editor' then
    select count(*) into deleted_count
    from (
      select 1
      from jsonb_array_elements(current_data->'weights') old_weight(item)
      where not exists (
        select 1 from jsonb_array_elements(p_data->'weights') new_weight(item)
        where new_weight.item->>'id' = old_weight.item->>'id'
      )
      union all
      select 1
      from jsonb_array_elements(current_data->'events') old_event(item)
      where not exists (
        select 1 from jsonb_array_elements(p_data->'events') new_event(item)
        where new_event.item->>'id' = old_event.item->>'id'
      )
      union all
      select 1
      from jsonb_array_elements(current_data->'diaries') old_diary(item)
      where not exists (
        select 1 from jsonb_array_elements(p_data->'diaries') new_diary(item)
        where new_diary.item->>'id' = old_diary.item->>'id'
      )
      union all
      select 1
      where current_data->'profile' is distinct from 'null'::jsonb
        and p_data->'profile' = 'null'::jsonb
    ) removed_records;
    if deleted_count > 1 then
      raise exception 'Editors can delete one record at a time';
    end if;
  end if;

  update public.household_state
  set data = p_data, version = version + 1, updated_at = now()
  where household_id = p_household_id and version = p_expected_version
  returning version into next_version;

  if next_version is null then
    raise exception 'SHARED_DATA_CONFLICT: another user saved changes first';
  end if;
  return next_version;
end;
$$;

create or replace function public.create_household_invite(p_email text, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_household_id uuid;
begin
  select household_id into current_household_id
  from public.household_members
  where user_id = auth.uid() and role = 'owner';
  if current_household_id is null then
    raise exception 'Only a household owner can invite members';
  end if;
  if length(btrim(p_email)) > 254 or lower(btrim(p_email)) !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(p_token) < 32 or length(p_token) > 128 then
    raise exception 'Invalid invitation token';
  end if;

  insert into public.household_invites (household_id, email, token_hash, created_by)
  values (
    current_household_id,
    lower(btrim(p_email)),
    encode(extensions.digest(p_token, 'sha256'), 'hex'),
    auth.uid()
  );
end;
$$;

create or replace function public.accept_household_invite(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.household_invites%rowtype;
  account_email text;
  email_confirmed_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in before accepting an invitation';
  end if;
  select lower(btrim(coalesce(account.email, ''))), account.email_confirmed_at
  into account_email, email_confirmed_at
  from auth.users account
  where account.id = auth.uid();
  if account_email is null or account_email = '' then
    raise exception 'A verified email address is required';
  end if;
  if email_confirmed_at is null then
    raise exception 'Confirm your email address before accepting an invitation';
  end if;
  if exists (select 1 from public.household_members where user_id = auth.uid()) then
    raise exception 'This account already belongs to a shared household';
  end if;

  select * into invitation
  from public.household_invites
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and email = account_email
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Invitation is invalid, expired, or was sent to a different email address';
  end if;

  insert into public.household_members (household_id, user_id, role)
  values (invitation.household_id, auth.uid(), 'editor');
  update public.household_invites set accepted_at = now() where id = invitation.id;
end;
$$;

create or replace function public.get_household_members()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_household_id uuid;
begin
  select household_id into current_household_id
  from public.household_members
  where user_id = auth.uid() and role = 'owner';
  if current_household_id is null then
    raise exception 'Only a household owner can manage members';
  end if;

  return (
    select coalesce(
      jsonb_agg(jsonb_build_object(
        'id', member.user_id,
        'email', account.email,
        'role', member.role
      ) order by member.created_at),
      '[]'::jsonb
    )
    from public.household_members member
    join auth.users account on account.id = member.user_id
    where member.household_id = current_household_id
  );
end;
$$;

create or replace function public.remove_household_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_household_id uuid;
begin
  select household_id into current_household_id
  from public.household_members
  where user_id = auth.uid() and role = 'owner';
  if current_household_id is null then
    raise exception 'Only a household owner can manage members';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'The owner cannot remove their own account';
  end if;

  delete from public.household_members
  where household_id = current_household_id
    and user_id = p_user_id
    and role = 'editor';
  if not found then
    raise exception 'Member not found';
  end if;
end;
$$;

revoke all on function public.create_household(text) from public, anon;
revoke all on function public.get_my_household() from public, anon;
revoke all on function public.save_household_data(uuid, jsonb, integer) from public, anon;
revoke all on function public.create_household_invite(text, text) from public, anon;
revoke all on function public.accept_household_invite(text) from public, anon;
revoke all on function public.get_household_members() from public, anon;
revoke all on function public.remove_household_member(uuid) from public, anon;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.get_my_household() to authenticated;
grant execute on function public.save_household_data(uuid, jsonb, integer) to authenticated;
grant execute on function public.create_household_invite(text, text) to authenticated;
grant execute on function public.accept_household_invite(text) to authenticated;
grant execute on function public.get_household_members() to authenticated;
grant execute on function public.remove_household_member(uuid) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'household_state'
  ) then
    alter publication supabase_realtime add table public.household_state;
  end if;
end;
$$;
