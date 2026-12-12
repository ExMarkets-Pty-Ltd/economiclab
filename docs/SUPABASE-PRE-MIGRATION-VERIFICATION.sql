-- EconomicLab public website: pre-migration read-only verification
-- Project: economiclab-public-data
-- Project reference: lueqgwbqvkjgxotdtlir
-- Website: https://economiclab.co.za
--
-- This script uses only catalog reads and aggregate read-only queries.
-- It does not create, alter, drop, insert, update, delete, truncate,
-- grant, revoke, or change configuration.

begin transaction read only;

with recursive
issuers as (
  select
    case
      when to_regprocedure('auth.jwt()') is null
        then null
      else coalesce(auth.jwt() ->> 'iss', '')
    end as raw_result
),
issuer_check as (
  select
    case
      when to_regprocedure('auth.jwt()') is null
        then 'WARNING'
    when raw_result is null
      then 'WARNING'
      when raw_result = 'https://lueqgwbqvkjgxotdtlir.supabase.co/auth/v1'
        then 'PASS'
      when raw_result = ''
        then 'WARNING'
      else 'FAILURE'
    end as status,
    case
      when to_regprocedure('auth.jwt()') is null
        then 'auth.jwt() is unavailable. Confirm the Dashboard project manually.'
      when raw_result is null
        then 'The SQL Editor request context has no JWT issuer. This is not evidence of a different project; confirm the Dashboard project manually.'
      when raw_result = 'https://lueqgwbqvkjgxotdtlir.supabase.co/auth/v1'
        then 'The SQL Editor JWT issuer matches lueqgwbqvkjgxotdtlir.'
      when raw_result = ''
        then 'The SQL Editor did not expose a JWT issuer. Confirm the Dashboard URL and project header manually.'
      else 'Unexpected JWT issuer. Stop unless this SQL Editor belongs to lueqgwbqvkjgxotdtlir.'
    end as meaning
  from issuers
),
auth_readability as (
  select
    to_regclass('auth.users') is not null
      and pg_catalog.has_table_privilege(current_user, 'auth.users', 'SELECT') as auth_users_selectable,
    to_regclass('auth.users') is not null
      and exists (
        select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'auth'
          and c.relname = 'users'
          and a.attname = 'raw_user_meta_data'
          and a.attnum > 0
          and not a.attisdropped
      ) as raw_metadata_available,
    to_regclass('public.member_profiles') is not null
      and pg_catalog.has_table_privilege(current_user, 'public.member_profiles', 'SELECT') as profile_selectable,
    to_regclass('public.member_profiles') is not null
      and exists (
        select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and a.attname = 'id'
          and a.attnum > 0
          and not a.attisdropped
      ) as profile_id_available
),
auth_backfill_xml as (
  select
    case
      when auth_users_selectable
       and profile_selectable
       and profile_id_available
        then pg_catalog.query_to_xml(
          'select count(*) as missing_profile_count ' ||
          'from auth.users au ' ||
          'where not exists (' ||
          'select 1 from public.member_profiles mp where mp.id = au.id)',
          true,
          false,
          ''
        )
      else null::xml
    end as doc
  from auth_readability
),
auth_identity_values as (
  select
    ar.auth_users_selectable,
    ar.raw_metadata_available,
    case
      when ar.auth_users_selectable
        then (select count(*) from auth.users)
      else null
    end as auth_user_count,
    case
      when ar.auth_users_selectable and ar.raw_metadata_available
        then (
          select count(*)
          from auth.users
          where coalesce(raw_user_meta_data ->> 'economiclab_registration', '') = 'true'
        )
      else null
    end as registration_metadata_true,
    case
      when ar.auth_users_selectable and ar.raw_metadata_available
        then (
          select count(*)
          from auth.users
          where coalesce(raw_user_meta_data ->> 'economiclab_registration', '') <> 'true'
        )
      else null
    end as other_or_existing
  from auth_readability ar
),
auth_backfill_values as (
  select
    case
      when doc is null then null
      else (pg_catalog.xpath('/row/missing_profile_count/text()', doc))[1]::text::bigint
    end as missing_profile_count
  from auth_backfill_xml
),
role_attributes as (
  select
    r.oid,
    r.rolname,
    r.rolsuper,
    r.rolinherit,
    r.rolbypassrls,
    r.rolcreaterole,
    r.rolcreatedb,
    r.rolreplication,
    r.rolcanlogin
  from pg_catalog.pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
),
role_memberships as (
  select
    r.rolname as target_role,
    r.oid as target_oid,
    r.rolname as parent_role,
    r.oid as parent_oid,
    0 as depth,
    array[r.oid] as visited,
    true as automatically_inherited,
    false as set_role_only,
    null::boolean as inherit_option,
    null::boolean as set_option,
    false as inheritance_visibility_unknown
  from pg_catalog.pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')

  union all

  select
    rm.target_role,
    rm.target_oid,
    parent.rolname as parent_role,
    parent.oid as parent_oid,
    rm.depth + 1 as depth,
    rm.visited || parent.oid as visited,
    case
      when edge.inherit_option is true
        then rm.automatically_inherited
      when edge.inherit_option is false
        then false
      else rm.automatically_inherited
        and member_role.rolinherit is true
    end,
    rm.set_role_only or edge.set_option is true,
    edge.inherit_option,
    edge.set_option,
    rm.inheritance_visibility_unknown
      or (
        edge.inherit_option is null
        and member_role.rolinherit is null
      )
  from role_memberships rm
  cross join lateral (
    select
      am.roleid,
      am.member,
      case
        when pg_catalog.to_jsonb(am) ->> 'inherit_option' = 'true' then true
        when pg_catalog.to_jsonb(am) ->> 'inherit_option' = 'false' then false
        else null
      end as inherit_option,
      case
        when pg_catalog.to_jsonb(am) ->> 'set_option' = 'true' then true
        when pg_catalog.to_jsonb(am) ->> 'set_option' = 'false' then false
        else null
      end as set_option
    from pg_catalog.pg_auth_members am
    where am.member = rm.parent_oid
  ) edge
  join pg_catalog.pg_roles member_role
    on member_role.oid = rm.parent_oid
  join pg_catalog.pg_roles parent
    on parent.oid = edge.roleid
  where not parent.oid = any(rm.visited)
),
checks(status, check_name, meaning) as (
  -- Project identity
  select 'MANUAL', 'Project identity',
         'Verify Dashboard name "economiclab-public-data", project reference "lueqgwbqvkjgxotdtlir", and website "https://economiclab.co.za".'
  union all
  select 'MANUAL', 'SQL Editor host identity',
         'Verify the SQL Editor host and JWT context belong to lueqgwbqvkjgxotdtlir.supabase.co.'
  union all
  select status, 'Project JWT issuer', meaning from issuer_check
  union all
  select
    case when to_regprocedure('auth.uid()') is null then 'FAILURE' else 'PASS' end,
    'auth.uid() availability',
    case when to_regprocedure('auth.uid()') is null
      then 'auth.uid() is missing; both proposed RPC functions cannot derive the signed-in identity.'
      else 'auth.uid() is available.'
    end

  -- Required schemas and roles
  union all
  select
    case when exists (select 1 from pg_catalog.pg_namespace where nspname = 'public')
           and exists (select 1 from pg_catalog.pg_namespace where nspname = 'auth')
      then 'PASS' else 'FAILURE' end,
    'Required public and auth schemas',
    'Both public and auth schemas must exist.'
  union all
  select
    case
      when r.oid is null then 'FAILURE'
      when expected.role_name = 'service_role' then 'MANUAL'
      else 'PASS'
    end,
    'Required role: ' || expected.role_name,
    case
      when r.oid is null then expected.role_name || ' is missing.'
      when expected.role_name = 'anon' then 'anon exists and should have no direct member-profile privileges.'
      when expected.role_name = 'authenticated' then 'authenticated exists and should receive member-profile SELECT and RPC EXECUTE only.'
      else 'service_role exists; review its privileges separately rather than treating its presence as a security pass.'
    end
  from (
    values ('anon'), ('authenticated'), ('service_role')
  ) expected(role_name)
  left join pg_catalog.pg_roles r on r.rolname = expected.role_name

  -- Auth prerequisites
  union all
  select
    case when to_regclass('auth.users') is not null then 'PASS' else 'FAILURE' end,
    'auth.users availability',
    case when to_regclass('auth.users') is not null
      then 'auth.users exists and is the source for the migration backfill.'
      else 'auth.users is missing; the migration cannot reference existing Auth identities.'
    end
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'auth'
        and c.relname = 'users'
        and a.attname = 'raw_user_meta_data'
        and a.attnum > 0
        and not a.attisdropped
    ) then 'PASS' else 'WARNING' end,
    'auth.users.raw_user_meta_data',
    'The migration reads username, full_name, economiclab_registration, terms_accepted and terms_version metadata.'

  -- Member-profile table
  union all
  select
    case when to_regclass('public.member_profiles') is not null
      then 'FAILURE' else 'PASS' end,
    'public.member_profiles table existence',
    case when to_regclass('public.member_profiles') is not null
      then 'The table already exists; CREATE TABLE will conflict.'
      else 'The table does not exist; no table-name conflict was found.'
    end
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'PASS'
      when exists (
        select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and a.attname in (
            'id', 'username', 'full_name', 'avatar_url',
            'terms_accepted_at', 'terms_version', 'onboarding_completed',
            'created_at', 'updated_at'
          )
          and a.attnum > 0
          and not a.attisdropped
      ) then 'INFORMATION'
      else 'WARNING'
    end,
    'Existing member-profile columns',
    'If the table exists, compare every listed migration column and type with the existing table.'
  union all
  select
    'INFORMATION',
    'Existing column: public.member_profiles.' || a.attname,
    pg_catalog.format_type(a.atttypid, a.atttypmod) ||
      case when a.attnotnull then '; NOT NULL' else '; nullable' end
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped

  -- Named index
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_class i
      join pg_catalog.pg_namespace n on n.oid = i.relnamespace
      where n.nspname = 'public'
        and i.relname = 'member_profiles_username_lower_unique'
        and i.relkind = 'i'
    ) then 'FAILURE' else 'PASS' end,
    'Index member_profiles_username_lower_unique',
    'The named unique lower(username) partial index must not already exist.'
  union all
  select
    case
      when to_regclass('public.member_profiles') is null
        then 'PASS'
      when exists (
        select 1
        from pg_catalog.pg_index ix
        join pg_catalog.pg_class i on i.oid = ix.indexrelid
        join pg_catalog.pg_namespace n on n.oid = i.relnamespace
        join pg_catalog.pg_class t on t.oid = ix.indrelid
        join pg_catalog.pg_namespace tn on tn.oid = t.relnamespace
        where tn.nspname = 'public'
          and t.relname = 'member_profiles'
          and i.relname = 'member_profiles_username_lower_unique'
          and ix.indisunique
          and ix.indisvalid
      ) then 'INFORMATION'
      else 'WARNING'
    end,
    'Existing username index compatibility',
    'If an existing table contains the index, verify it enforces lower(username) WHERE username IS NOT NULL.'
  union all
  select
    'INFORMATION',
    'Existing index: ' || i.relname,
    pg_catalog.pg_get_indexdef(i.oid) ||
      '; unique=' || ix.indisunique ||
      '; valid=' || ix.indisvalid
  from pg_catalog.pg_index ix
  join pg_catalog.pg_class i on i.oid = ix.indexrelid
  join pg_catalog.pg_namespace n on n.oid = i.relnamespace
  join pg_catalog.pg_class t on t.oid = ix.indrelid
  join pg_catalog.pg_namespace tn on tn.oid = t.relnamespace
  where tn.nspname = 'public'
    and t.relname = 'member_profiles'

  -- Named constraints
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_constraint con
      join pg_catalog.pg_class c on c.oid = con.conrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'member_profiles'
        and con.conname = 'member_profiles_username_format'
    ) then 'FAILURE' else 'PASS' end,
    'Constraint member_profiles_username_format',
    'The migration-named username-format constraint must not already exist.'
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_constraint con
      join pg_catalog.pg_class c on c.oid = con.conrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'member_profiles'
        and con.conname = 'member_profiles_completed_requires_terms_and_username'
    ) then 'FAILURE' else 'PASS' end,
    'Constraint member_profiles_completed_requires_terms_and_username',
    'The migration-named completed-profile constraint must not already exist.'
  union all
  select
    'INFORMATION',
    'Existing constraint: ' || con.conname,
    pg_catalog.pg_get_constraintdef(con.oid, true)
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'member_profiles'

  -- Named functions
  union all
  select
    case when p.oid is null then 'PASS' else 'FAILURE' end,
    'Function ' || expected.function_name || '(' || expected.arguments || ')',
    case when p.oid is null
      then 'No exact migration signature conflict exists.'
      else 'An exact migration function signature already exists.'
    end
  from (
    values
      ('set_member_profile_updated_at', ''),
      ('create_member_profile_for_auth_user', ''),
      ('complete_member_profile', 'text, text, text, boolean, text'),
      ('update_member_profile', 'text, text, text')
  ) expected(function_name, arguments)
  left join pg_catalog.pg_proc p
    on p.proname = expected.function_name
   and p.pronamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public')
   and pg_catalog.pg_get_function_identity_arguments(p.oid) = expected.arguments

  -- Function security and search_path
  union all
  select
    case
      when p.prosecdef
       and exists (
         select 1
         from unnest(p.proconfig) setting
         where setting = 'search_path='
       )
        then 'PASS'
      else 'FAILURE'
    end,
    'Function security: ' || p.proname,
    'Expected SECURITY DEFINER with an empty search_path; proconfig=' ||
      coalesce(pg_catalog.array_to_string(p.proconfig, ', '), '(none)')
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('complete_member_profile', 'update_member_profile')
  union all
  select
    case
      when lower(pg_catalog.pg_get_functiondef(p.oid)) like '%auth.uid()%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) like '%terms_accepted_at%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) like '%terms_version%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) like '%onboarding_completed%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Complete-profile RPC implementation',
    'Complete RPC must derive auth.uid(), validate Terms, and set onboarding_completed=true.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'complete_member_profile'
    and pg_catalog.pg_get_function_identity_arguments(p.oid) =
      'text, text, text, boolean, text'
  union all
  select
    case
      when lower(pg_catalog.pg_get_functiondef(p.oid)) like '%auth.uid()%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) like '%onboarding_completed = true%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) not like '%terms_accepted_at%'
       and lower(pg_catalog.pg_get_functiondef(p.oid)) not like '%terms_version%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Update-profile RPC implementation',
    'Update RPC must derive auth.uid(), require onboarding_completed=true, and not modify Terms or onboarding fields.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'update_member_profile'
    and pg_catalog.pg_get_function_identity_arguments(p.oid) =
      'text, text, text'

  -- Named triggers
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_trigger tr
      join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
      join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
      where tr.tgname = 'member_profiles_set_updated_at'
        and tn.nspname = 'public'
        and tc.relname = 'member_profiles'
        and not tr.tgisinternal
    ) then 'FAILURE' else 'PASS' end,
    'Trigger member_profiles_set_updated_at',
    'The named BEFORE UPDATE trigger on public.member_profiles must not already exist.'
  union all
  select
    case when exists (
      select 1
      from pg_catalog.pg_trigger tr
      join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
      join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
      where tr.tgname = 'on_public_auth_user_created_create_member_profile'
        and tn.nspname = 'auth'
        and tc.relname = 'users'
        and not tr.tgisinternal
    ) then 'FAILURE' else 'PASS' end,
    'Trigger on_public_auth_user_created_create_member_profile',
    'The named AFTER INSERT trigger on auth.users must not already exist.'
  union all
  select
    'INFORMATION',
    'Existing trigger: ' || tr.tgname,
    tn.nspname || '.' || tc.relname || '; ' ||
      pg_catalog.pg_get_triggerdef(tr.oid)
  from pg_catalog.pg_trigger tr
  join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
  join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
  where not tr.tgisinternal
    and (
      tr.tgname = 'member_profiles_set_updated_at'
      or tr.tgname = 'on_public_auth_user_created_create_member_profile'
    )

  -- RLS and policies
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'PASS'
      when (
        select c.relrowsecurity
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = 'member_profiles'
      ) then 'WARNING'
      else 'PASS'
    end,
    'public.member_profiles RLS status',
    'A table already enabled for RLS is a warning; confirm all existing policies before migration.'
  union all
  select
    case
      when exists (
        select 1 from pg_catalog.pg_policies
        where schemaname = 'public'
          and tablename = 'member_profiles'
          and (
            policyname = 'Members can read their own profile'
            or cmd = 'UPDATE'
            or policyname ilike '%update%'
          )
      ) then 'FAILURE'
      else 'PASS'
    end,
    'Named SELECT and direct UPDATE policies',
    'The owner-only SELECT policy name is checked for conflicts, and no direct UPDATE policy may exist.'
  union all
  select
    case
      when cmd <> 'SELECT' then 'FAILURE'
      when coalesce(pg_catalog.array_to_string(roles, ','), '') !~ '(^|,)authenticated(,|$)'
        then 'FAILURE'
      when coalesce(qual, '') ilike '%id%'
       and coalesce(qual, '') ilike '%auth.uid()%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Policy Members can read their own profile',
    'Existing policy must be SELECT for authenticated only, with USING (id = (SELECT auth.uid())).'
  from pg_catalog.pg_policies
  where schemaname = 'public'
    and tablename = 'member_profiles'
    and policyname = 'Members can read their own profile'
  union all
  select
    'INFORMATION',
    'Existing policy: ' || policyname,
    'command=' || cmd ||
      '; roles=' || coalesce(pg_catalog.array_to_string(roles, ','), '') ||
      '; using=' || coalesce(qual, '(none)')
  from pg_catalog.pg_policies
  where schemaname = 'public'
    and tablename = 'member_profiles'

  -- Table and RPC privileges
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'PASS'
      when role_name = 'PUBLIC' then
        case when exists (
          select 1
          from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid = c.relnamespace
          cross join lateral pg_catalog.aclexplode(
            coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
          ) acl
          where n.nspname = 'public'
            and c.relname = 'member_profiles'
            and acl.grantee = 0
            and acl.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
        ) then 'FAILURE' else 'PASS' end
      when role_name = 'anon' then
        case when pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'SELECT')
               or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'INSERT')
               or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'UPDATE')
               or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'DELETE')
          then 'FAILURE' else 'PASS' end
      when role_name = 'authenticated' then
        case when pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'SELECT')
               and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'INSERT')
               and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'UPDATE')
               and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'DELETE')
          then 'PASS' else 'FAILURE' end
      else 'MANUAL'
    end,
    'Final table privileges: ' || role_name,
    case
      when role_name = 'PUBLIC' then 'PUBLIC must have no direct member-profile privileges.'
      when role_name = 'anon' then 'anon must have no direct member-profile privileges.'
      when role_name = 'authenticated' then 'authenticated must have SELECT only.'
      else 'service_role table privileges require separate review.'
    end
  from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) role_check(role_name)
  union all
  select
    case
      when target_role.oid is null then 'UNKNOWN'
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      when target_role.rolname = 'anon' then
        case
          when bool_or(pg_catalog.has_table_privilege(
            target_role.oid,
            c.oid,
            privilege.privilege_type
          ))
            then 'FAILURE'
          else 'PASS'
        end
      when target_role.rolname = 'authenticated' then
        case
          when pg_catalog.has_table_privilege(target_role.oid, c.oid, 'SELECT')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'INSERT')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'UPDATE')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'DELETE')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'TRUNCATE')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'REFERENCES')
           and not pg_catalog.has_table_privilege(target_role.oid, c.oid, 'TRIGGER')
            then 'PASS'
          else 'FAILURE'
        end
      else 'MANUAL'
    end,
    'Effective table privileges: ' || target_role.rolname,
    case
      when target_role.oid is null
        then 'Target role is missing; effective privileges are UNKNOWN.'
      when to_regclass('public.member_profiles') is null
        then 'public.member_profiles is absent; effective privileges are UNKNOWN.'
      when target_role.rolname = 'service_role'
        then 'Effective privilege matrix reported; service_role remains MANUAL until full review.'
      when target_role.rolname = 'anon'
        then 'Expected: no effective SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER.'
      else 'Expected: effective SELECT only; no INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER.'
    end
  from pg_catalog.pg_roles target_role
  cross join (
    values
      ('SELECT'),
      ('INSERT'),
      ('UPDATE'),
      ('DELETE'),
      ('TRUNCATE'),
      ('REFERENCES'),
      ('TRIGGER')
  ) privilege(privilege_type)
  left join pg_catalog.pg_class c
    on c.relname = 'member_profiles'
   and c.relnamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public')
  where target_role.rolname in ('anon', 'authenticated', 'service_role')
  group by target_role.oid, target_role.rolname, c.oid
  union all
  select
    'INFORMATION',
    'Effective table privilege: ' || target_role.rolname || ' ' || privilege_type,
    case
      when target_role.oid is null
        then 'UNKNOWN - target role is missing'
      when c.oid is null
        then 'UNKNOWN - public.member_profiles is absent'
      else privilege_type || '=' ||
           pg_catalog.has_table_privilege(target_role.oid, c.oid, privilege_type)::text
    end
  from pg_catalog.pg_roles target_role
  cross join (
    values
      ('SELECT'),
      ('INSERT'),
      ('UPDATE'),
      ('DELETE'),
      ('TRUNCATE'),
      ('REFERENCES'),
      ('TRIGGER')
  ) privilege(privilege_type)
  left join pg_catalog.pg_class c
    on c.relname = 'member_profiles'
   and c.relnamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public')
  where target_role.rolname in ('anon', 'authenticated', 'service_role')
  union all
  select
    case
      when target_role.oid is null then 'UNKNOWN'
      when c.oid is null then 'UNKNOWN'
      when target_role.rolname = 'anon'
        then case
          when pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)
            then 'FAILURE'
          else 'PASS'
        end
      when target_role.rolname = 'authenticated'
        then case
          when privilege_type = 'SELECT'
           and not pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, 'SELECT')
            then 'FAILURE'
          when privilege_type in ('INSERT', 'UPDATE', 'REFERENCES')
           and pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)
            then 'FAILURE'
          else 'PASS'
        end
      else 'MANUAL'
    end,
    'Effective column privilege: ' || target_role.rolname || ' ' || a.attname || ' ' || privilege_type,
    case
      when target_role.oid is null
        then 'UNKNOWN - target role is missing'
      when c.oid is null
        then 'UNKNOWN - public.member_profiles is absent'
      when target_role.rolname = 'service_role'
        then 'Effective value=' ||
             pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)::text ||
             '; manual review required'
      else 'Effective value=' ||
           pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)::text
    end
  from pg_catalog.pg_roles target_role
  cross join pg_catalog.pg_attribute a
  join pg_catalog.pg_class c
    on c.oid = a.attrelid
  join pg_catalog.pg_namespace n
    on n.oid = c.relnamespace
  cross join (
    values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')
  ) privilege(privilege_type)
  where target_role.rolname in ('anon', 'authenticated', 'service_role')
    and n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      when not exists (
        select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and c.relkind = 'r'
          and a.attnum > 0
          and not a.attisdropped
      ) then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'Effective column privilege matrix coverage',
    'No matrix rows are returned if the table or all existing columns are absent; otherwise review the effective column rows above.'
  union all
  select
    'INFORMATION',
    'Explicit column ACL: ' || coalesce(role.rolname, 'PUBLIC') || ' ' ||
      a.attname || ' ' || acl.privilege_type,
    'grantable=' || acl.is_grantable::text
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c
    on c.oid = a.attrelid
  join pg_catalog.pg_namespace n
    on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(a.attacl) acl
  left join pg_catalog.pg_roles role
    on role.oid = acl.grantee
  where n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped
    and a.attacl is not null
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'Explicit column ACL coverage',
    'No explicit column ACL rows do not prove the effective matrix is safe; review effective column privileges and inherited roles.'
  union all
  select
    'INFORMATION',
    'Existing table privilege: ' || grantee || ' ' || privilege_type,
    table_schema || '.' || table_name ||
      '; grantable=' || is_grantable
  from information_schema.table_privileges
  where table_schema = 'public'
    and table_name = 'member_profiles'
  union all
  select
    'INFORMATION',
    'Existing column privilege: ' || grantee || ' ' || privilege_type || ' ' || column_name,
    table_schema || '.' || table_name ||
      '; grantable=' || is_grantable
  from information_schema.column_privileges
  where table_schema = 'public'
    and table_name = 'member_profiles'
  union all
  select
    case
      when not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'SELECT')
        then 'FAILURE'
      when pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'UPDATE')
        then 'FAILURE'
      else 'PASS'
    end,
    'Authenticated direct profile UPDATE',
    'authenticated must have SELECT and no direct UPDATE privilege.'
  where to_regclass('public.member_profiles') is not null
  union all
  select
    case
      when expected_role.role_name = 'PUBLIC'
        then case when exists (
          select 1
          from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
          where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
        ) then 'FAILURE' else 'PASS' end
      when expected_role.role_name = 'anon'
        then case when pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
          then 'FAILURE' else 'PASS' end
      else
        case when pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
          then 'PASS' else 'FAILURE' end
    end,
    'RPC ' || p.proname || '(' ||
      pg_catalog.pg_get_function_identity_arguments(p.oid) || ') EXECUTE: ' ||
      expected_role.role_name,
    case
      when expected_role.role_name = 'authenticated'
        then 'authenticated must have EXECUTE.'
      else 'PUBLIC and anon must not have EXECUTE.'
    end
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  cross join (values ('PUBLIC'), ('anon'), ('authenticated')) expected_role(role_name)
  where n.nspname = 'public'
    and p.proname in ('complete_member_profile', 'update_member_profile')
  union all
  select
    case
      when r.rolname is null
        or r.rolname in ('anon', 'authenticated')
        then 'FAILURE'
      else 'WARNING'
    end,
    'Helper EXECUTE: ' || p.proname,
    'PUBLIC, anon and authenticated must not have EXECUTE; review any other role grant.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  cross join lateral pg_catalog.aclexplode(
    coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
  ) acl
  left join pg_catalog.pg_roles r on r.oid = acl.grantee
  where n.nspname = 'public'
    and p.proname in ('set_member_profile_updated_at', 'create_member_profile_for_auth_user')
    and acl.privilege_type = 'EXECUTE'
  union all
  select
    case
      when ra.rolname = 'service_role'
        then 'MANUAL'
      when ra.rolsuper is null
        or ra.rolinherit is null
        or ra.rolbypassrls is null
        then 'UNKNOWN'
      when ra.rolname in ('anon', 'authenticated')
       and (ra.rolsuper or ra.rolbypassrls)
        then 'FAILURE'
      else 'INFORMATION'
    end,
    'Role attributes: ' || ra.rolname,
    'SUPERUSER=' || ra.rolsuper::text ||
      '; INHERIT=' || ra.rolinherit::text ||
      '; BYPASSRLS=' || ra.rolbypassrls::text ||
      '; CREATEROLE=' || ra.rolcreaterole::text ||
      '; CREATEDB=' || ra.rolcreatedb::text ||
      '; REPLICATION=' || ra.rolreplication::text ||
      '; CANLOGIN=' || ra.rolcanlogin::text
  from role_attributes ra
  where ra.rolname in ('anon', 'authenticated', 'service_role')
  union all
  select
    'UNKNOWN',
    'Role attributes unavailable: ' || expected_role.rolname,
    'Required role attributes could not be read from pg_roles.'
  from (
    values ('anon'), ('authenticated'), ('service_role')
  ) expected_role(rolname)
  left join role_attributes ra
    on ra.rolname = expected_role.rolname
  where ra.oid is null
  union all
  select
    case
      when target.rolname = 'service_role' then 'MANUAL'
      when ra.oid is null
        or ra.rolinherit is null
        or set_option_text is null
        then 'UNKNOWN'
      when inherit_option_text = 'true'
        then 'INFORMATION'
      when set_option_text = 'true'
        then 'INFORMATION'
      else 'INFORMATION'
    end,
    'Direct role membership: ' || target.rolname || ' -> ' || parent.rolname,
    'admin_option=' || coalesce((pg_catalog.to_jsonb(am) ->> 'admin_option')::boolean, false)::text ||
      '; inherit_option=' || coalesce(inherit_option_text, 'unknown') ||
      '; set_option=' || coalesce(set_option_text, 'unknown') ||
      '; semantics=' ||
      case
        when inherit_option_text = 'true' and set_option_text = 'true'
          then 'automatic inheritance and SET ROLE'
        when inherit_option_text = 'true'
          then 'automatic inheritance'
        when inherit_option_text = 'false' and set_option_text = 'true'
          then 'SET ROLE only'
        when inherit_option_text = 'false' and set_option_text = 'false'
          then 'neither automatically inherited nor SET-ROLE-enabled'
        when set_option_text = 'true'
          then 'SET ROLE only'
        when ra.rolinherit and inherit_option_text is null
          then 'automatic inheritance by role INHERIT fallback'
        else 'unknown or non-effective for inheritance'
      end
  from pg_catalog.pg_roles target
  join pg_catalog.pg_auth_members am
    on am.member = target.oid
  join pg_catalog.pg_roles parent
    on parent.oid = am.roleid
  left join role_attributes ra
    on ra.rolname = target.rolname
  cross join lateral (
    select
      pg_catalog.to_jsonb(am) ->> 'inherit_option' as inherit_option_text,
      pg_catalog.to_jsonb(am) ->> 'set_option' as set_option_text
  ) membership_options
  where target.rolname in ('anon', 'authenticated', 'service_role')
  union all
  select
    case
      when target.rolname = 'service_role' then 'MANUAL'
      else 'INFORMATION'
    end,
    'Neither inherited nor SET-ROLE enabled: ' || target.rolname || ' -> ' || parent.rolname,
    'inherit_option=false and set_option=false; neither automatic inheritance nor SET ROLE is enabled'
  from pg_catalog.pg_roles target
  join pg_catalog.pg_auth_members am
    on am.member = target.oid
  join pg_catalog.pg_roles parent
    on parent.oid = am.roleid
  where target.rolname in ('anon', 'authenticated', 'service_role')
    and pg_catalog.to_jsonb(am) ->> 'inherit_option' = 'false'
    and pg_catalog.to_jsonb(am) ->> 'set_option' = 'false'
  union all
  select
    case
      when rm.target_role = 'service_role' then 'MANUAL'
      else 'INFORMATION'
    end,
    'Automatic inherited role membership: ' || rm.target_role || ' -> ' || rm.parent_role,
    'depth=' || rm.depth::text ||
      '; inherit_option=' || coalesce(rm.inherit_option::text, 'unknown') ||
      '; membership and role INHERIT attributes make this path automatically inheritable'
  from role_memberships rm
  where rm.depth > 0
    and rm.automatically_inherited
  union all
  select
    case
      when rm.target_role = 'service_role' then 'MANUAL'
      else 'INFORMATION'
    end,
    'SET-ROLE-only role membership: ' || rm.target_role || ' -> ' || rm.parent_role,
    'depth=' || rm.depth::text ||
      '; set_option=' || coalesce(rm.set_option::text, 'unknown') ||
      '; privileges require SET ROLE and are not automatically inherited'
  from role_memberships rm
  where rm.depth > 0
    and rm.set_role_only
    and not rm.automatically_inherited
  union all
  select
    case
      when rm.target_role = 'service_role' then 'MANUAL'
      else 'INFORMATION'
    end,
    'Neither inherited nor SET-ROLE enabled: ' || rm.target_role || ' -> ' || rm.parent_role,
    'depth=' || rm.depth::text ||
      '; inherit_option=false and set_option=false at a traversed edge'
  from role_memberships rm
  where rm.depth > 0
    and rm.inherit_option is false
    and rm.set_option is false
  union all
  select
    'UNKNOWN',
    'Unknown membership inheritance: ' || rm.target_role || ' -> ' || rm.parent_role,
    'depth=' || rm.depth::text ||
      '; inherit_option or role INHERIT visibility could not establish automatic inheritance'
  from role_memberships rm
  where rm.depth > 0
    and not rm.automatically_inherited
    and (
      rm.inherit_option is null
      or rm.inheritance_visibility_unknown
    )
  union all
  select
    case
      when target_role.rolname = 'service_role' then 'MANUAL'
      else 'INFORMATION'
    end,
    'Membership summary: ' || target_role.rolname,
    'No direct or indirect role membership found'
  from pg_catalog.pg_roles target_role
  where target_role.rolname in ('anon', 'authenticated', 'service_role')
    and not exists (
      select 1
      from role_memberships rm
      where rm.target_role = target_role.rolname
        and rm.depth > 0
    )

  -- Existing Auth identities and backfill
  union all
  select
    case
      when auth_users_selectable then 'PASS'
      else 'FAILURE'
    end,
    'Auth user count readability',
    case
      when auth_users_selectable
        then 'The SQL Editor role can SELECT auth.users, so the aggregate Auth-user count is readable.'
      else 'The SQL Editor role cannot safely read auth.users. Auth-user count is UNKNOWN.'
    end
  from auth_readability
  union all
  select
    case
      when raw_metadata_available then 'PASS'
      else 'WARNING'
    end,
    'Auth registration metadata readability',
    case
      when raw_metadata_available
        then 'raw_user_meta_data is available for aggregate registration-metadata counts.'
      else 'raw_user_meta_data is unavailable or unreadable. Registration metadata counts are UNKNOWN.'
    end
  from auth_readability
  union all
  select
    case
      when to_regclass('auth.users') is null then 'FAILURE'
      when auth_identity_values.auth_user_count is null then 'UNKNOWN'
      when auth_identity_values.registration_metadata_true is null
        or auth_identity_values.other_or_existing is null
        then 'WARNING'
      else 'INFORMATION'
    end,
    'Auth identity counts',
    case
      when to_regclass('auth.users') is null
        then 'auth.users is unavailable.'
      when auth_identity_values.auth_user_count is null
        then 'Auth identity count UNKNOWN: the aggregate query could not be read safely. Metadata counts are also UNKNOWN.'
      when auth_identity_values.registration_metadata_true is null
        or auth_identity_values.other_or_existing is null
        then 'total=' || auth_identity_values.auth_user_count ||
             '; registration metadata counts are UNKNOWN.'
      else 'total=' || auth_identity_values.auth_user_count ||
           ', registration_metadata_true=' || auth_identity_values.registration_metadata_true ||
           ', other_or_existing=' || auth_identity_values.other_or_existing
    end
  from auth_identity_values
  union all
  select
    case
      when to_regclass('auth.users') is null then 'FAILURE'
      when to_regclass('public.member_profiles') is null
        then case when ai.auth_user_count is null
          then 'UNKNOWN' else 'INFORMATION' end
      when ab.missing_profile_count is null
        then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'Existing-user profile backfill',
    case
      when to_regclass('auth.users') is null
        then 'auth.users is unavailable; backfill impact cannot be checked.'
      when to_regclass('public.member_profiles') is null
        then case
          when ai.auth_user_count is null
            then 'public.member_profiles is absent, but existing Auth identity count is UNKNOWN.'
          else 'public.member_profiles is absent. ' ||
               ai.auth_user_count ||
               ' existing Auth identity or identities would be backfill candidates.'
        end
      when ab.missing_profile_count is null
        then 'The existing table lacks a safely comparable id column.'
      else 'Existing member_profiles missing-profile count=' ||
           ab.missing_profile_count ||
           '; these Auth identities would be backfill candidates.'
    end
  from auth_backfill_values ab
  cross join auth_identity_values ai
  union all
  select
    'INFORMATION',
    'Read-only verification complete',
    'Review every FAILURE and WARNING row. The script has not modified any database object or setting.'
)
select status, check_name, meaning
from checks
order by
  case status
    when 'FAILURE' then 1
    when 'WARNING' then 2
    when 'UNKNOWN' then 3
    when 'MANUAL' then 4
    when 'PASS' then 5
    else 6
  end,
  check_name;

rollback;
