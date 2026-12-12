-- EconomicLab public website: post-migration read-only verification
-- Project: economiclab-public-data
-- Project reference: lueqgwbqvkjgxotdtlir
-- Migration: 20261209000001_public_member_profiles.sql
--
-- Read-only catalog and aggregate inspection only.
-- It never executes RPCs or trigger functions and never exposes user identifiers.

begin transaction read only;

with
checks(status, check_name, meaning) as (
  -- Project identity
  select 'MANUAL', 'Project identity',
         'Verify Dashboard name "economiclab-public-data", project reference "lueqgwbqvkjgxotdtlir", and website "https://economiclab.co.za".'

  -- Table and expected columns
  union all
  select
    case when to_regclass('public.member_profiles') is not null
      then 'PASS' else 'FAILURE' end,
    'public.member_profiles exists',
    case when to_regclass('public.member_profiles') is not null
      then 'The profile table exists.'
      else 'public.member_profiles is missing.' end
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'FAILURE'
      when count(*) = 9 then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles expected columns',
    'Expected id, username, full_name, avatar_url, terms_accepted_at, terms_version, onboarding_completed, created_at, and updated_at.'
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attname in (
      'id', 'username', 'full_name', 'avatar_url', 'terms_accepted_at',
      'terms_version', 'onboarding_completed', 'created_at', 'updated_at'
    )
    and a.attnum > 0
    and not a.attisdropped
  union all
  select
    'INFORMATION',
    'member_profiles column: ' || a.attname,
    pg_catalog.format_type(a.atttypid, a.atttypmod) ||
      case when a.attnotnull then '; NOT NULL' else '; nullable' end ||
      case
        when ad.adbin is null then ''
        else '; default=' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)
      end
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  left join pg_catalog.pg_attrdef ad
    on ad.adrelid = a.attrelid
   and ad.adnum = a.attnum
  where n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped
  union all
  select
    case
      when a.attname is null then 'FAILURE'
      when a.atttypid = t.oid
       and a.attnotnull = expected.must_be_not_null
        then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles data type: ' || expected.column_name,
    'Expected ' || expected.type_name ||
      '; actual=' ||
      coalesce(pg_catalog.format_type(a.atttypid, a.atttypmod), 'missing')
  from (
    values
      ('id', 'uuid', true),
      ('username', 'text', false),
      ('full_name', 'text', true),
      ('avatar_url', 'text', false),
      ('terms_accepted_at', 'timestamp with time zone', false),
      ('terms_version', 'text', false),
      ('onboarding_completed', 'boolean', true),
      ('created_at', 'timestamp with time zone', true),
      ('updated_at', 'timestamp with time zone', true)
  ) expected(column_name, type_name, must_be_not_null)
  left join pg_catalog.pg_attribute a
    on a.attname = expected.column_name
   and a.attrelid = to_regclass('public.member_profiles')
   and a.attnum > 0
   and not a.attisdropped
  left join pg_catalog.pg_type t
    on t.typname = case expected.type_name
      when 'uuid' then 'uuid'
      when 'text' then 'text'
      when 'timestamp with time zone' then 'timestamptz'
      when 'boolean' then 'bool'
    end

  -- RLS and policies
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'FAILURE'
      when exists (
        select 1
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and c.relrowsecurity
      ) then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles RLS enabled',
    'RLS must be enabled on public.member_profiles.'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_policies
        where schemaname = 'public'
          and tablename = 'member_profiles'
          and policyname = 'Members can read their own profile'
          and cmd = 'SELECT'
          and pg_catalog.array_to_string(roles, ',') like '%authenticated%'
          and coalesce(qual, '') ilike '%id%'
          and coalesce(qual, '') ilike '%auth.uid%'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'Owner-only SELECT policy',
    'Members can read their own profile must be SELECT for authenticated and use id = auth.uid().'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_policies
        where schemaname = 'public'
          and tablename = 'member_profiles'
          and cmd = 'UPDATE'
      ) then 'FAILURE'
      else 'PASS'
    end,
    'No direct UPDATE policy',
    'No UPDATE policy may exist on public.member_profiles.'
  union all
  select
    case
      when count(*) = 1 then 'PASS'
      when count(*) = 0 then 'FAILURE'
      else 'WARNING'
    end,
    'Unexpected member-profile policies',
    'Exactly one policy is expected; zero or additional policies require investigation.'
  from pg_catalog.pg_policies
  where schemaname = 'public'
    and tablename = 'member_profiles'
  union all
  select
    'INFORMATION',
    'Existing member-profile policy: ' || policyname,
    'command=' || cmd ||
      '; roles=' || coalesce(pg_catalog.array_to_string(roles, ','), '') ||
      '; using=' || coalesce(qual, '(none)')
  from pg_catalog.pg_policies
  where schemaname = 'public'
    and tablename = 'member_profiles'

  -- Index and constraints
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_index ix
        join pg_catalog.pg_class i on i.oid = ix.indexrelid
        join pg_catalog.pg_namespace n on n.oid = i.relnamespace
        where n.nspname = 'public'
          and i.relname = 'member_profiles_username_lower_unique'
          and ix.indisunique
          and ix.indisvalid
      ) then 'PASS'
      else 'FAILURE'
    end,
    'Username unique partial index',
    'member_profiles_username_lower_unique must be a valid unique index on lower(username) with username IS NOT NULL.'
  union all
  select
    case
      when pg_catalog.pg_get_indexdef(i.oid) ilike '%lower(username)%'
       and pg_catalog.pg_get_indexdef(i.oid) ilike '%username is not null%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Username index definition',
    'Verify index uses lower(username) and WHERE username IS NOT NULL.'
  from pg_catalog.pg_index ix
  join pg_catalog.pg_class i on i.oid = ix.indexrelid
  join pg_catalog.pg_namespace n on n.oid = i.relnamespace
  where n.nspname = 'public'
    and i.relname = 'member_profiles_username_lower_unique'
  union all
  select
    'INFORMATION',
    'Index member_profiles_username_lower_unique',
    pg_catalog.pg_get_indexdef(i.oid)
  from pg_catalog.pg_index ix
  join pg_catalog.pg_class i on i.oid = ix.indexrelid
  join pg_catalog.pg_namespace n on n.oid = i.relnamespace
  where n.nspname = 'public'
    and i.relname = 'member_profiles_username_lower_unique'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_class c on c.oid = con.conrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and con.conname = 'member_profiles_username_format'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'Username format constraint',
    'member_profiles_username_format must exist.'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_class c on c.oid = con.conrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and con.contype = 'p'
          and con.conname = 'member_profiles_pkey'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles primary key',
    'member_profiles_pkey must exist on id.'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_class c on c.oid = con.conrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and con.contype = 'f'
          and con.conname = 'member_profiles_id_fkey'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles Auth foreign key',
    'member_profiles_id_fkey must reference auth.users(id) ON DELETE CASCADE.'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_class c on c.oid = con.conrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'member_profiles'
          and con.conname = 'member_profiles_completed_requires_terms_and_username'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'Completed profile constraint',
    'member_profiles_completed_requires_terms_and_username must exist.'
  union all
  select
    'INFORMATION',
    'Constraint: ' || con.conname,
    pg_catalog.pg_get_constraintdef(con.oid, true)
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'member_profiles'

  -- Functions
  union all
  select
    case
      when p.oid is null then 'FAILURE'
      else 'PASS'
    end,
    'Function ' || expected.function_name || '(' || expected.arguments || ')',
    'The exact migration function signature must exist.'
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
   and p.oid = pg_catalog.to_regprocedure(
     'public.' || expected.function_name || '(' ||
     case
       when expected.arguments = '' then ''
       else expected.arguments
     end || ')'
   )
  union all
  select
    case
      when p.oid is null then 'FAILURE'
      when p.proname = 'create_member_profile_for_auth_user' and p.prosecdef
        then 'PASS'
      when p.proname = 'set_member_profile_updated_at' and not p.prosecdef
        then 'PASS'
      else 'FAILURE'
    end,
    'Trigger helper function security: ' || p.proname,
    'create_member_profile_for_auth_user must be SECURITY DEFINER; set_member_profile_updated_at must not be SECURITY DEFINER.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('set_member_profile_updated_at', 'create_member_profile_for_auth_user')
    and p.oid in (
      pg_catalog.to_regprocedure('public.set_member_profile_updated_at()'),
      pg_catalog.to_regprocedure('public.create_member_profile_for_auth_user()')
    )
  union all
  select
    case
      when p.prosecdef
       and exists (
         select 1
         from unnest(p.proconfig) setting
         where setting = 'search_path=""'
       )
       and not exists (
         select 1
         from unnest(p.proconfig) setting
         where setting like 'search_path=%'
           and setting <> 'search_path=""'
       )
        then 'PASS'
      else 'FAILURE'
    end,
    'SECURITY DEFINER and empty search_path: ' || p.proname,
    'Both profile RPCs must be SECURITY DEFINER with search_path="" .'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('complete_member_profile', 'update_member_profile')
    and p.oid in (
      pg_catalog.to_regprocedure('public.complete_member_profile(text,text,text,boolean,text)'),
      pg_catalog.to_regprocedure('public.update_member_profile(text,text,text)')
    )
  union all
  select
    'INFORMATION',
    'Function definition: ' || p.proname,
    pg_catalog.pg_get_function_identity_arguments(p.oid) ||
      '; SECURITY DEFINER=' || p.prosecdef::text ||
      '; proconfig=' ||
      coalesce(pg_catalog.array_to_string(p.proconfig, ', '), '(none)')
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in (
      'set_member_profile_updated_at',
      'create_member_profile_for_auth_user',
      'complete_member_profile',
      'update_member_profile'
    )

  -- Effective and explicit table privileges
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      when role_name = 'PUBLIC' then
        case
          when exists (
            select 1
            from pg_catalog.pg_class c
            join pg_catalog.pg_namespace n on n.oid = c.relnamespace
            cross join lateral pg_catalog.aclexplode(
              coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
            ) acl
            where n.nspname = 'public'
              and c.relname = 'member_profiles'
              and acl.grantee = 0
          ) then 'FAILURE'
          else 'PASS'
        end
      when role_name = 'anon' then
        case
          when pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'SELECT')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'INSERT')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'UPDATE')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'DELETE')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'TRUNCATE')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'REFERENCES')
            or pg_catalog.has_table_privilege('anon', 'public.member_profiles', 'TRIGGER')
            then 'FAILURE'
          else 'PASS'
        end
      when role_name = 'authenticated' then
        case
          when pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'SELECT')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'INSERT')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'UPDATE')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'DELETE')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'TRUNCATE')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'REFERENCES')
           and not pg_catalog.has_table_privilege('authenticated', 'public.member_profiles', 'TRIGGER')
            then 'PASS'
          else 'FAILURE'
        end
      else 'MANUAL'
    end,
    'Effective table privileges: ' || role_name,
    case
      when role_name = 'PUBLIC' then 'PUBLIC must have no table privileges.'
      when role_name = 'anon' then 'anon must have no table privileges.'
      when role_name = 'authenticated' then 'authenticated must have SELECT only.'
      else 'service_role privileges require manual review.'
    end
  from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) role_check(role_name)
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: SELECT',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'SELECT'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: INSERT',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'INSERT'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: UPDATE',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'UPDATE'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: DELETE',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'DELETE'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: TRUNCATE',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'TRUNCATE'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: REFERENCES',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'REFERENCES'
      )::text
  union all
  select
    case
      when to_regclass('public.member_profiles') is null then 'UNKNOWN'
      else 'INFORMATION'
    end,
    'service_role table privilege: TRIGGER',
    'effective=' ||
      pg_catalog.has_table_privilege(
        'service_role',
        'public.member_profiles',
        'TRIGGER'
      )::text
  union all
  select
    'INFORMATION',
    'Explicit table privilege: ' || grantee || ' ' || privilege_type,
    table_schema || '.' || table_name ||
      '; grantable=' || is_grantable
  from information_schema.table_privileges
  where table_schema = 'public'
    and table_name = 'member_profiles'

  -- Effective and explicit column privileges
  union all
  select
    case
      when target_role.oid is null then 'UNKNOWN'
      when c.oid is null then 'UNKNOWN'
      when target_role.rolname = 'anon' then
        case
          when pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)
            then 'FAILURE'
          else 'PASS'
        end
      when target_role.rolname = 'authenticated' then
        case
          when privilege_type = 'SELECT'
           and pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, 'SELECT')
            then 'PASS'
          when privilege_type in ('INSERT', 'UPDATE', 'REFERENCES')
           and pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)
            then 'FAILURE'
          else 'PASS'
        end
      else 'MANUAL'
    end,
    'Effective column privilege: ' || target_role.rolname || ' ' || a.attname || ' ' || privilege_type,
    'Effective value=' ||
      pg_catalog.has_column_privilege(target_role.oid, c.oid, a.attname, privilege_type)::text
  from pg_catalog.pg_roles target_role
  cross join pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) privilege(privilege_type)
  where target_role.rolname in ('anon', 'authenticated', 'service_role')
    and n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped
  union all
  select
    'INFORMATION',
    'Explicit column ACL: ' || coalesce(role.rolname, 'PUBLIC') || ' ' ||
      a.attname || ' ' || acl.privilege_type,
    'grantable=' || acl.is_grantable::text
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(a.attacl) acl
  left join pg_catalog.pg_roles role on role.oid = acl.grantee
  where n.nspname = 'public'
    and c.relname = 'member_profiles'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped
    and a.attacl is not null
  union all
  select
    'INFORMATION',
    'service_role direct role membership',
    'parent=' || parent.rolname ||
      '; admin_option=' ||
      coalesce((pg_catalog.to_jsonb(am) ->> 'admin_option')::text, 'unknown') ||
      '; inherit_option=' ||
      coalesce(pg_catalog.to_jsonb(am) ->> 'inherit_option', 'unknown') ||
      '; set_option=' ||
      coalesce(pg_catalog.to_jsonb(am) ->> 'set_option', 'unknown')
  from pg_catalog.pg_roles target
  join pg_catalog.pg_auth_members am
    on am.member = target.oid
  join pg_catalog.pg_roles parent
    on parent.oid = am.roleid
  where target.rolname = 'service_role'

  -- RPC EXECUTE privileges
  union all
  select
    case
      when expected_role.role_name = 'PUBLIC'
        then case
          when exists (
            select 1
            from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
            where acl.grantee = 0
              and acl.privilege_type = 'EXECUTE'
          ) then 'FAILURE'
          else 'PASS'
        end
      when expected_role.role_name = 'anon'
        then case
          when pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
            then 'FAILURE'
          else 'PASS'
        end
      when expected_role.role_name = 'authenticated'
        then case
          when pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
            then 'PASS'
          else 'FAILURE'
        end
      else 'MANUAL'
    end,
    'RPC EXECUTE: ' || p.proname || '(' ||
      pg_catalog.pg_get_function_identity_arguments(p.oid) || ') ' ||
      expected_role.role_name,
    'PUBLIC and anon must have no EXECUTE; authenticated must have EXECUTE; service_role requires manual review.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  cross join (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) expected_role(role_name)
  where n.nspname = 'public'
    and p.proname in ('complete_member_profile', 'update_member_profile')
    and p.oid in (
      pg_catalog.to_regprocedure('public.complete_member_profile(text,text,text,boolean,text)'),
      pg_catalog.to_regprocedure('public.update_member_profile(text,text,text)')
    )
  union all
  select
    'INFORMATION',
    'service_role RPC EXECUTE: ' || p.proname,
    'effective=' ||
      pg_catalog.has_function_privilege(
        'service_role',
        p.oid,
        'EXECUTE'
      )::text
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.oid in (
      pg_catalog.to_regprocedure('public.complete_member_profile(text,text,text,boolean,text)'),
      pg_catalog.to_regprocedure('public.update_member_profile(text,text,text)')
    )

  -- Trigger verification
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_trigger tr
        join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
        join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
        where not tr.tgisinternal
          and tn.nspname = 'public'
          and tc.relname = 'member_profiles'
          and tr.tgname = 'member_profiles_set_updated_at'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'member_profiles timestamp trigger',
    'member_profiles_set_updated_at must exist on public.member_profiles.'
  union all
  select
    case
      when exists (
        select 1
        from pg_catalog.pg_trigger tr
        join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
        join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
        where not tr.tgisinternal
          and tn.nspname = 'auth'
          and tc.relname = 'users'
          and tr.tgname = 'on_public_auth_user_created_create_member_profile'
      ) then 'PASS'
      else 'FAILURE'
    end,
    'Auth user profile trigger',
    'on_public_auth_user_created_create_member_profile must exist on auth.users.'
  union all
  select
    'INFORMATION',
    'Existing trigger: ' || tn.nspname || '.' || tc.relname || '.' || tr.tgname,
    pg_catalog.pg_get_triggerdef(tr.oid)
  from pg_catalog.pg_trigger tr
  join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
  join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
  where not tr.tgisinternal
    and (
      (tn.nspname = 'public' and tc.relname = 'member_profiles')
      or tr.tgname = 'on_public_auth_user_created_create_member_profile'
    )
  union all
  select
    case
      when pg_catalog.pg_get_triggerdef(tr.oid) ilike '%before update%'
       and pg_catalog.pg_get_triggerdef(tr.oid) ilike '%set_member_profile_updated_at%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Timestamp trigger timing',
    'member_profiles_set_updated_at must be BEFORE UPDATE and call set_member_profile_updated_at().'
  from pg_catalog.pg_trigger tr
  join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
  join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
  where tr.tgname = 'member_profiles_set_updated_at'
    and tn.nspname = 'public'
    and tc.relname = 'member_profiles'
  union all
  select
    case
      when pg_catalog.pg_get_triggerdef(tr.oid) ilike '%after insert%'
       and pg_catalog.pg_get_triggerdef(tr.oid) ilike '%create_member_profile_for_auth_user%'
        then 'PASS'
      else 'FAILURE'
    end,
    'Auth trigger timing',
    'on_public_auth_user_created_create_member_profile must be AFTER INSERT on auth.users.'
  from pg_catalog.pg_trigger tr
  join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
  join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
  where tr.tgname = 'on_public_auth_user_created_create_member_profile'
    and tn.nspname = 'auth'
    and tc.relname = 'users'
  union all
  select
    case
      when count(*) = 1 then 'PASS'
      else 'WARNING'
    end,
    'Unexpected member_profiles triggers',
    'Exactly one trigger is expected on public.member_profiles; additional triggers require review.'
  from pg_catalog.pg_trigger tr
  join pg_catalog.pg_class tc on tc.oid = tr.tgrelid
  join pg_catalog.pg_namespace tn on tn.oid = tc.relnamespace
  where not tr.tgisinternal
    and tn.nspname = 'public'
    and tc.relname = 'member_profiles'

  -- Trigger helper functions and EXECUTE
  union all
  select
    case
      when p.oid is not null then 'PASS'
      else 'FAILURE'
    end,
    'Trigger helper: ' || expected.function_name,
    'The exact helper function signature must exist.'
  from (
    values
      ('set_member_profile_updated_at', ''),
      ('create_member_profile_for_auth_user', '')
  ) expected(function_name, arguments)
  left join pg_catalog.pg_proc p
    on p.proname = expected.function_name
   and p.pronamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public')
   and p.oid = pg_catalog.to_regprocedure(
     'public.' || expected.function_name || '()'
   )
  union all
  select
    case
      when r.rolname is null
        or r.rolname in ('anon', 'authenticated')
        then 'FAILURE'
      when r.rolname = 'service_role'
        then 'MANUAL'
      when r.rolname = 'postgres'
        then 'PASS'
      else 'WARNING'
    end,
    'Helper EXECUTE: ' || p.proname || ' ' ||
      coalesce(r.rolname, 'PUBLIC'),
    'PUBLIC, anon and authenticated must have no EXECUTE; service_role requires manual review.'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  cross join lateral pg_catalog.aclexplode(
    coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
  ) acl
  left join pg_catalog.pg_roles r on r.oid = acl.grantee
  where n.nspname = 'public'
    and p.proname in ('set_member_profile_updated_at', 'create_member_profile_for_auth_user')
    and acl.privilege_type = 'EXECUTE'

  -- Market-data isolation
  union all
  select
    'INFORMATION',
    'Market-data catalog snapshot',
    'The migration references only public.member_profiles and auth.users. Catalog state cannot prove historical non-modification of unrelated tables.'
  union all
  select
    'INFORMATION',
    'Public market-data object: ' || c.relname,
    'Existing public relation; migration does not name this object.'
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'v', 'm', 'p')
    and c.relname ilike any (
      array['%market%', '%calendar%', '%quote%', '%instrument%', '%broker%']
    )
  union all
  select
    'INFORMATION',
    'Public market-data function: ' || p.proname,
    pg_catalog.pg_get_function_identity_arguments(p.oid) ||
      '; migration does not name this function'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname ilike any (
      array['%market%', '%calendar%', '%quote%', '%instrument%', '%broker%']
    )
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
