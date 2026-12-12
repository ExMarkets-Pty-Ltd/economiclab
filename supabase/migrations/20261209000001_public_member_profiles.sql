-- Review against the live public project before applying. This migration is
-- additive and intentionally fails if its named objects already exist.

create table public.member_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text,
  full_name text not null default '' check (char_length(full_name) <= 120),
  avatar_url text check (
    avatar_url is null
    or (
      char_length(avatar_url) <= 2048
      and avatar_url ~ '^https://'
    )
  ),
  terms_accepted_at timestamptz,
  terms_version text check (terms_version is null or char_length(terms_version) <= 40),
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint member_profiles_username_format check (
    username is null or (
      username = lower(username)
      and username ~ '^[a-z0-9_]{3,32}$'
    )
  ),
  constraint member_profiles_completed_requires_terms_and_username check (
    not onboarding_completed
    or (
      username is not null
      and char_length(btrim(full_name)) between 1 and 120
      and terms_accepted_at is not null
      and terms_version = 'public-terms-v1'
    )
  )
);

create unique index member_profiles_username_lower_unique
  on public.member_profiles (lower(username))
  where username is not null;

-- Preserve existing Auth identities without inventing usernames or consent history.
insert into public.member_profiles (id, full_name)
select
  auth_user.id,
  left(btrim(coalesce(auth_user.raw_user_meta_data ->> 'full_name', '')), 120)
from auth.users as auth_user
on conflict (id) do nothing;

create function public.set_member_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_member_profile_updated_at()
  from public, anon, authenticated;

create trigger member_profiles_set_updated_at
before update on public.member_profiles
for each row execute function public.set_member_profile_updated_at();

create function public.create_member_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := nullif(lower(btrim(new.raw_user_meta_data ->> 'username')), '');
  v_full_name text := left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120);
begin
  if new.raw_user_meta_data ->> 'economiclab_registration' = 'true' then
    if new.raw_user_meta_data ->> 'terms_accepted' is distinct from 'true' then
      raise exception 'Terms acceptance is required to create a public member account';
    end if;
    if v_username is null or v_username !~ '^[a-z0-9_]{3,32}$' then
      raise exception 'A valid username is required to create a public member account';
    end if;
    if v_full_name = '' then
      raise exception 'A full name is required to create a public member account';
    end if;
    if nullif(btrim(new.raw_user_meta_data ->> 'terms_version'), '') is null then
      raise exception 'Terms version is required to create a public member account';
    end if;
    if new.raw_user_meta_data ->> 'terms_version' is distinct from 'public-terms-v1' then
      raise exception 'The current public website Terms version must be accepted';
    end if;

    insert into public.member_profiles (
      id, username, full_name, terms_accepted_at, terms_version, onboarding_completed
    )
    values (
      new.id,
      v_username,
      v_full_name,
      pg_catalog.now(),
      'public-terms-v1',
      true
    );
  else
    insert into public.member_profiles (
      id, username, full_name, terms_accepted_at, terms_version, onboarding_completed
    )
    values (
      new.id,
      null,
      left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120),
      null,
      null,
      false
    );
  end if;
  return new;
end;
$$;

revoke all on function public.create_member_profile_for_auth_user()
  from public, anon, authenticated;

create trigger on_public_auth_user_created_create_member_profile
after insert on auth.users
for each row execute function public.create_member_profile_for_auth_user();

create function public.complete_member_profile(
  p_full_name text,
  p_username text,
  p_avatar_url text,
  p_terms_accepted boolean,
  p_terms_version text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text := nullif(lower(btrim(p_username)), '');
  v_existing_terms_version text;
  v_existing_terms_accepted_at timestamptz;
  v_new_terms_accepted_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_username is null or v_username !~ '^[a-z0-9_]{3,32}$' then
    raise exception 'A valid username is required';
  end if;
  if p_full_name is null or char_length(btrim(p_full_name)) not between 1 and 120 then
    raise exception 'A valid full name is required';
  end if;
  if p_avatar_url is not null
     and (
       char_length(p_avatar_url) > 2048
       or p_avatar_url !~ '^https://'
     ) then
    raise exception 'Avatar URL must use HTTPS and remain at most 2048 characters';
  end if;
  if p_terms_accepted is distinct from true
     or p_terms_version is distinct from 'public-terms-v1' then
    raise exception 'Current Terms acceptance is required';
  end if;

  select terms_version, terms_accepted_at
    into v_existing_terms_version, v_existing_terms_accepted_at
  from public.member_profiles
  where id = v_user_id
  for update;

  if not found then
    raise exception 'Public member profile not found';
  end if;

  if v_existing_terms_version is not distinct from p_terms_version
     and v_existing_terms_accepted_at is not null then
    v_new_terms_accepted_at := v_existing_terms_accepted_at;
  else
    v_new_terms_accepted_at := pg_catalog.now();
  end if;

  update public.member_profiles
  set
    username = v_username,
    full_name = left(btrim(p_full_name), 120),
    avatar_url = p_avatar_url,
    terms_accepted_at = v_new_terms_accepted_at,
    terms_version = 'public-terms-v1',
    onboarding_completed = true,
    updated_at = pg_catalog.now()
  where id = v_user_id;

  if not found then
    raise exception 'Public member profile not found';
  end if;
end;
$$;

revoke all on function public.complete_member_profile(text, text, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_member_profile(text, text, text, boolean, text)
  to authenticated;

create function public.update_member_profile(
  p_full_name text,
  p_username text,
  p_avatar_url text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text := nullif(lower(btrim(p_username)), '');
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_username is null or v_username !~ '^[a-z0-9_]{3,32}$' then
    raise exception 'A valid username is required';
  end if;
  if p_full_name is null or char_length(btrim(p_full_name)) not between 1 and 120 then
    raise exception 'A valid full name is required';
  end if;
  if p_avatar_url is not null
     and (
       char_length(p_avatar_url) > 2048
       or p_avatar_url !~ '^https://'
     ) then
    raise exception 'Avatar URL must use HTTPS and remain at most 2048 characters';
  end if;

  update public.member_profiles
  set
    username = v_username,
    full_name = left(btrim(p_full_name), 120),
    avatar_url = p_avatar_url,
    updated_at = pg_catalog.now()
  where id = v_user_id
    and onboarding_completed = true;

  if not found then
    raise exception 'Completed public member profile not found';
  end if;
end;
$$;

revoke all on function public.update_member_profile(text, text, text)
  from public, anon, authenticated;
grant execute on function public.update_member_profile(text, text, text)
  to authenticated;

alter table public.member_profiles enable row level security;
revoke all on table public.member_profiles from public, anon, authenticated;
grant select on table public.member_profiles to authenticated;

create policy "Members can read their own profile"
on public.member_profiles
for select
to authenticated
using (id = (select auth.uid()));

