-- Apply only to a newly provisioned, dedicated public-site project after approval.
-- Never apply this migration to the authenticated EconomicLab application's project.

create extension if not exists pgcrypto;

do $$
declare
  v_extension_schema text;
  v_function_body text;
begin
  select n.nspname into v_extension_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';
  if v_extension_schema is null then
    raise exception 'pgcrypto must be installed before calendar migrations';
  end if;

  v_function_body := format('select %I.digest($1, %L)', v_extension_schema, 'sha256');
  execute format(
    'create function public.calendar_sha256(p_data bytea) returns bytea language sql immutable strict set search_path = pg_catalog as %L',
    v_function_body
  );
end;
$$;

create type public.calendar_permission_status as enum (
  'unresolved',
  'conditional',
  'approved',
  'prohibited'
);

create type public.calendar_dataset_status as enum (
  'registered',
  'implemented',
  'live_tested',
  'operational',
  'disabled'
);

create type public.calendar_dataset_kind as enum (
  'registry_only',
  'release_schedule',
  'indicator_series'
);

create type public.calendar_observation_type as enum (
  'actual',
  'consensus',
  'previous',
  'revised_previous',
  'economiclab_forecast'
);

create type public.calendar_observation_role as enum (
  'official',
  'consensus',
  'economiclab_forecast'
);

create type public.calendar_value_status as enum (
  'reported',
  'missing',
  'not_applicable',
  'unavailable'
);

create type public.calendar_ingestion_status as enum (
  'running',
  'succeeded',
  'partial',
  'failed',
  'skipped'
);

create type public.calendar_run_mode as enum (
  'scheduled_live',
  'manual_live_test',
  'fixture'
);

create type public.calendar_deletion_status as enum (
  'pending',
  'approved',
  'denied',
  'completed'
);

create table public.calendar_countries (
  country_code text primary key check (country_code ~ '^[A-Z]{2}$'),
  country_name text not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  display_timezone text not null,
  created_at timestamptz not null default now()
);

create table public.calendar_sources (
  source_id text primary key,
  country_code text not null references public.calendar_countries(country_code),
  publisher text not null,
  source_role text not null,
  official_url text not null check (official_url like 'https://%'),
  access_method text not null,
  authentication text not null,
  update_frequency_note text not null,
  rate_limit_note text not null,
  evidence_status text not null check (
    evidence_status in ('documented', 'partial', 'unverified', 'blocked')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.calendar_source_datasets (
  dataset_id text primary key,
  source_id text not null references public.calendar_sources(source_id),
  data_scope text not null,
  dataset_kind public.calendar_dataset_kind not null,
  expected_endpoint_url text check (
    expected_endpoint_url is null or expected_endpoint_url like 'https://%'
  ),
  dataset_status public.calendar_dataset_status not null default 'registered',
  adapter_version text,
  adapter_implemented_at timestamptz,
  live_tested_at timestamptz,
  last_success_at timestamptz,
  freshness_interval_seconds integer not null default 86400
    check (freshness_interval_seconds > 0),
  can_create_events boolean not null default false,
  can_set_canonical_metadata boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dataset_id, source_id),
  check (
    dataset_status in ('registered', 'disabled')
    or (
      dataset_kind <> 'registry_only'
      and expected_endpoint_url is not null
      and adapter_version is not null
      and adapter_implemented_at is not null
    )
  ),
  check (
    dataset_status not in ('live_tested', 'operational')
    or (live_tested_at is not null and last_success_at is not null)
  ),
  check (
    dataset_status <> 'operational'
    or last_success_at is not null
  ),
  check (not can_set_canonical_metadata or can_create_events)
);

create table public.calendar_source_licenses (
  license_id uuid primary key default gen_random_uuid(),
  dataset_id text not null references public.calendar_source_datasets(dataset_id),
  license_version text not null,
  license_class text not null check (license_class in ('A', 'B', 'C')),
  storage_permission_status public.calendar_permission_status not null default 'unresolved',
  public_display_permission_status public.calendar_permission_status not null default 'unresolved',
  api_redistribution_permission_status public.calendar_permission_status not null default 'unresolved',
  ai_use_permission_status public.calendar_permission_status not null default 'unresolved',
  terms_url text check (terms_url is null or terms_url like 'https://%'),
  evidence_url text not null check (evidence_url like 'https://%'),
  evidence_note text not null check (length(trim(evidence_note)) > 0),
  evidence_recorded_at timestamptz not null default now(),
  reviewed_at date not null,
  verified_at timestamptz,
  verified_by text,
  review_due_at date not null,
  expires_at timestamptz,
  attribution_text text,
  is_current boolean not null default true,
  revoked_at timestamptz,
  revoked_by text,
  revocation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dataset_id, license_version),
  check (
    license_class <> 'A'
    or (
      storage_permission_status = 'approved'
      and public_display_permission_status = 'approved'
      and api_redistribution_permission_status = 'approved'
    )
  ),
  check (
    license_class <> 'B'
    or (
      public_display_permission_status = 'approved'
      and api_redistribution_permission_status = 'prohibited'
    )
  ),
  check (
    not (
      storage_permission_status = 'approved'
      or public_display_permission_status = 'approved'
      or api_redistribution_permission_status = 'approved'
      or ai_use_permission_status = 'approved'
    )
    or (
      terms_url is not null
      and evidence_note <> ''
      and verified_at is not null
      and verified_by is not null
      and length(trim(verified_by)) > 0
      and review_due_at > current_date
    )
  ),
  check (
    public_display_permission_status <> 'approved'
    or (attribution_text is not null and length(trim(attribution_text)) > 0)
  ),
  check (
    api_redistribution_permission_status <> 'approved'
    or (attribution_text is not null and length(trim(attribution_text)) > 0)
  ),
  check (
    (revoked_at is null and revoked_by is null and revocation_reason is null)
    or (
      revoked_at is not null
      and revoked_by is not null
      and length(trim(revoked_by)) > 0
      and revocation_reason is not null
      and length(trim(revocation_reason)) > 0
    )
  )
);

create unique index calendar_source_licenses_one_current
  on public.calendar_source_licenses(dataset_id)
  where is_current;

create table public.calendar_source_license_audit (
  audit_id uuid primary key default gen_random_uuid(),
  license_id uuid not null,
  action text not null check (action in ('insert', 'update')),
  actor text not null,
  previous_record jsonb,
  new_record jsonb,
  recorded_at timestamptz not null default now()
);

create function public.audit_calendar_source_license()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.calendar_source_license_audit (
      license_id, action, actor, previous_record, new_record
    )
    values (
      new.license_id,
      'insert',
      coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), session_user::text),
      null,
      to_jsonb(new)
    );
    return new;
  end if;

  insert into public.calendar_source_license_audit (
    license_id, action, actor, previous_record, new_record
  )
  values (
    old.license_id,
    'update',
    coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), session_user::text),
    to_jsonb(old),
    to_jsonb(new)
  );
  return new;
end;
$$;

create function public.prevent_calendar_license_delete()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'License records are retained; revoke or supersede the current record instead'
    using errcode = '55000';
end;
$$;

create trigger calendar_source_license_audit
after insert or update on public.calendar_source_licenses
for each row execute function public.audit_calendar_source_license();

create trigger calendar_source_license_no_delete
before delete on public.calendar_source_licenses
for each row execute function public.prevent_calendar_license_delete();

comment on table public.calendar_source_licenses is
  'Private evidence of dataset permissions; retained across dataset content purges as compliance provenance.';
comment on table public.calendar_source_license_audit is
  'Private append-only permission history; retained across dataset content purges to substantiate historical rights decisions.';

create table public.calendar_indicators (
  indicator_id uuid primary key default gen_random_uuid(),
  stable_key text not null unique,
  country_code text not null references public.calendar_countries(country_code),
  name text not null,
  description text,
  category text not null,
  frequency text,
  unit text,
  reference_period_convention text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.calendar_indicator_sources (
  indicator_id uuid not null references public.calendar_indicators(indicator_id),
  dataset_id text not null,
  source_id text not null,
  source_series_id text not null,
  observation_role public.calendar_observation_role not null,
  is_primary boolean not null default false,
  source_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (indicator_id, dataset_id, source_series_id),
  unique (indicator_id, dataset_id, observation_role),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id)
);

create unique index calendar_indicator_one_primary_source_per_role
  on public.calendar_indicator_sources(indicator_id, observation_role)
  where is_primary;

create table public.calendar_events (
  event_id uuid primary key default gen_random_uuid(),
  canonical_key text not null unique,
  country_code text not null references public.calendar_countries(country_code),
  indicator_id uuid references public.calendar_indicators(indicator_id),
  event_name text not null,
  description text,
  category text not null,
  impact text not null default 'unknown' check (
    impact in ('low', 'medium', 'high', 'unknown')
  ),
  metadata_dataset_id text not null references public.calendar_source_datasets(dataset_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, indicator_id)
);

create table public.calendar_event_source_identities (
  dataset_id text not null,
  source_id text not null,
  source_event_id text not null,
  event_id uuid not null references public.calendar_events(event_id),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (dataset_id, source_event_id),
  unique (dataset_id, source_event_id, event_id),
  unique (dataset_id, source_id, source_event_id, event_id),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id)
);

create index calendar_event_source_identity_event
  on public.calendar_event_source_identities(event_id);

create table public.calendar_ingestion_runs (
  run_id uuid primary key default gen_random_uuid(),
  dataset_id text not null,
  source_id text not null,
  run_mode public.calendar_run_mode not null,
  status public.calendar_ingestion_status not null default 'running',
  attempt integer not null default 1 check (attempt > 0),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  records_seen integer not null default 0 check (records_seen >= 0),
  records_inserted integer not null default 0 check (records_inserted >= 0),
  records_changed integer not null default 0 check (records_changed >= 0),
  records_unchanged integer not null default 0 check (records_unchanged >= 0),
  records_persisted integer not null default 0 check (records_persisted >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  next_retry_at timestamptz,
  response_evidence jsonb not null default '{}'::jsonb,
  response_evidence_verified boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  unique (run_id, dataset_id, source_id),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  check (
    not response_evidence_verified
    or (
      status = 'succeeded'
      and run_mode in ('scheduled_live', 'manual_live_test')
      and finished_at is not null
      and records_seen > 0
      and records_persisted > 0
      and coalesce(response_evidence->>'origin' = 'live', false)
      and coalesce(response_evidence->>'bodySha256' ~ '^[a-f0-9]{64}$', false)
      and coalesce(response_evidence->>'httpStatus' ~ '^2[0-9][0-9]$', false)
      and nullif(response_evidence->>'endpointUrl', '') is not null
      and nullif(response_evidence->>'adapterVersion', '') is not null
      and nullif(response_evidence->>'receivedAt', '') is not null
    )
  )
);

comment on column public.calendar_ingestion_runs.response_evidence_verified is
  'Set only by the live ingestion RPC after it validates response bytes; never represents SQL fixtures as live proof.';

create index calendar_ingestion_runs_dataset_started
  on public.calendar_ingestion_runs(dataset_id, started_at desc);

create table public.calendar_event_source_records (
  source_record_id uuid primary key default gen_random_uuid(),
  dataset_id text not null,
  source_id text not null,
  source_event_id text not null,
  event_id uuid not null,
  run_id uuid not null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  raw_payload jsonb not null,
  normalized_payload jsonb not null,
  retrieved_at timestamptz not null,
  unique (dataset_id, source_event_id, payload_hash),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  foreign key (run_id, dataset_id, source_id)
    references public.calendar_ingestion_runs(run_id, dataset_id, source_id),
  foreign key (dataset_id, source_event_id, event_id)
    references public.calendar_event_source_identities(dataset_id, source_event_id, event_id)
);

create table public.calendar_event_schedules (
  schedule_version_id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.calendar_events(event_id),
  dataset_id text not null,
  source_id text not null,
  source_event_id text not null,
  run_id uuid not null,
  source_scheduled_date date,
  scheduled_date date not null,
  scheduled_at_utc timestamptz,
  source_local_time text,
  source_timezone text,
  source_utc_offset text,
  time_precision text not null check (
    time_precision in ('date', 'hour', 'minute', 'second', 'unknown')
  ),
  event_status text not null check (
    event_status in ('scheduled', 'released', 'delayed', 'cancelled', 'postponed', 'unknown')
  ),
  reference_period text,
  source_published_at timestamptz,
  official_source_url text check (
    official_source_url is null or official_source_url like 'https://%'
  ),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  retrieved_at timestamptz not null,
  unique (dataset_id, source_event_id, payload_hash),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  foreign key (run_id, dataset_id, source_id)
    references public.calendar_ingestion_runs(run_id, dataset_id, source_id),
  foreign key (dataset_id, source_event_id, event_id)
    references public.calendar_event_source_identities(dataset_id, source_event_id, event_id),
  check (
    (
      time_precision = 'date'
      and scheduled_at_utc is null
      and source_local_time is null
      and source_timezone is null
      and source_utc_offset is null
    )
    or (time_precision = 'unknown' and scheduled_at_utc is null)
    or (
      time_precision in ('hour', 'minute', 'second')
      and (scheduled_at_utc is not null or source_local_time is not null)
    )
  )
);

create index calendar_event_schedules_date
  on public.calendar_event_schedules(scheduled_date, event_id);

create table public.calendar_observations (
  observation_id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  indicator_id uuid not null references public.calendar_indicators(indicator_id),
  event_id uuid,
  source_event_id text,
  dataset_id text not null,
  source_id text not null,
  source_observation_id text not null,
  source_version text not null,
  observation_type public.calendar_observation_type not null,
  observation_date date not null,
  reference_period text,
  value numeric,
  unit text,
  value_status public.calendar_value_status not null,
  source_published_at timestamptz,
  retrieved_at timestamptz not null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  source_metadata jsonb not null default '{}'::jsonb,
  unique (dataset_id, source_observation_id, observation_type, source_version),
  unique (
    observation_id, indicator_id, dataset_id, source_id, source_observation_id,
    observation_type, reference_period
  ),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  foreign key (run_id, dataset_id, source_id)
    references public.calendar_ingestion_runs(run_id, dataset_id, source_id),
  foreign key (event_id, indicator_id)
    references public.calendar_events(event_id, indicator_id),
  foreign key (dataset_id, source_id, source_event_id, event_id)
    references public.calendar_event_source_identities(
      dataset_id, source_id, source_event_id, event_id
    ),
  check (
    (event_id is null and source_event_id is null)
    or (event_id is not null and source_event_id is not null)
  ),
  check (
    (value_status = 'reported' and value is not null)
    or (value_status <> 'reported' and value is null)
  ),
  check (
    observation_type <> 'consensus'
    or (
      source_metadata ? 'forecast_provider'
      and
      jsonb_typeof(source_metadata->'forecast_provider') = 'string'
      and length(trim(source_metadata->>'forecast_provider')) > 0
    )
  ),
  check (
    observation_type <> 'economiclab_forecast'
    or (
      source_metadata ? 'forecast_model_id'
      and
      jsonb_typeof(source_metadata->'forecast_model_id') = 'string'
      and length(trim(source_metadata->>'forecast_model_id')) > 0
    )
  )
);

create index calendar_observations_indicator_date
  on public.calendar_observations(indicator_id, observation_date desc);

create index calendar_observations_event_type
  on public.calendar_observations(event_id, observation_type, retrieved_at desc);

create index calendar_observations_ingestion_run
  on public.calendar_observations(run_id);

create table public.calendar_observation_revisions (
  revision_id uuid primary key default gen_random_uuid(),
  indicator_id uuid not null references public.calendar_indicators(indicator_id),
  dataset_id text not null,
  source_id text not null,
  source_observation_id text not null,
  observation_type public.calendar_observation_type not null,
  reference_period text,
  previous_observation_id uuid not null references public.calendar_observations(observation_id),
  revised_observation_id uuid not null references public.calendar_observations(observation_id),
  revision_timestamp timestamptz not null,
  revision_reason text,
  created_at timestamptz not null default now(),
  unique (previous_observation_id, revised_observation_id),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  check (previous_observation_id <> revised_observation_id)
);

create index calendar_observation_revisions_indicator_time
  on public.calendar_observation_revisions(indicator_id, revision_timestamp desc);

create table public.calendar_ingestion_errors (
  error_id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  dataset_id text not null,
  source_id text not null,
  error_code text not null,
  message text not null,
  retryable boolean not null default false,
  attempt integer not null check (attempt > 0),
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id),
  foreign key (run_id, dataset_id, source_id)
    references public.calendar_ingestion_runs(run_id, dataset_id, source_id)
);

create table public.calendar_data_quality_checks (
  check_id uuid primary key default gen_random_uuid(),
  dataset_id text not null,
  source_id text not null,
  event_id uuid references public.calendar_events(event_id) on delete set null,
  observation_id uuid references public.calendar_observations(observation_id) on delete set null,
  check_name text not null,
  status text not null check (status in ('passed', 'warning', 'failed')),
  severity text not null check (severity in ('info', 'low', 'medium', 'high', 'critical')),
  details jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now(),
  check (num_nonnulls(event_id, observation_id) <= 1),
  foreign key (dataset_id, source_id)
    references public.calendar_source_datasets(dataset_id, source_id)
);

create index calendar_data_quality_checks_checked
  on public.calendar_data_quality_checks(checked_at desc);

create function public.validate_calendar_data_quality_check()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.event_id is not null and not exists (
    select 1
    from public.calendar_event_source_identities i
    where i.dataset_id = new.dataset_id
      and i.source_id = new.source_id
      and i.event_id = new.event_id
  ) then
    raise exception 'Data-quality event does not belong to its dataset and source';
  end if;

  if new.observation_id is not null and not exists (
    select 1
    from public.calendar_observations o
    where o.observation_id = new.observation_id
      and o.dataset_id = new.dataset_id
      and o.source_id = new.source_id
  ) then
    raise exception 'Data-quality observation does not belong to its dataset and source';
  end if;

  return new;
end;
$$;

create trigger calendar_data_quality_check_validate
before insert or update on public.calendar_data_quality_checks
for each row execute function public.validate_calendar_data_quality_check();

comment on table public.calendar_data_quality_checks is
  'Dataset-scoped validation details; removed with the associated dataset during an approved purge.';

create table public.calendar_data_deletion_requests (
  request_id uuid primary key default gen_random_uuid(),
  dataset_id text references public.calendar_source_datasets(dataset_id),
  requested_by text,
  reason text,
  retention_basis text,
  audit_retention_permitted boolean not null default false,
  status public.calendar_deletion_status not null default 'pending',
  approved_by text,
  approved_at timestamptz,
  denied_reason text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (
    status <> 'approved'
    or (
      dataset_id is not null
      and approved_by is not null
      and approved_at is not null
      and retention_basis is not null
      and length(trim(retention_basis)) > 0
    )
  )
);

create table public.calendar_data_deletion_audit (
  request_id uuid primary key,
  dataset_id text not null,
  completed_by text not null,
  deleted_source_records integer not null,
  deleted_schedules integer not null,
  deleted_observations integer not null,
  deleted_revisions integer not null,
  deleted_events integer not null,
  deleted_event_identities integer not null,
  deleted_indicator_sources integer not null,
  deleted_quality_checks integer not null,
  deleted_ingestion_errors integer not null,
  deleted_ingestion_runs integer not null,
  retention_basis text not null,
  completed_at timestamptz not null default now()
);

create function public.reject_calendar_history_update()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'Calendar history rows are append-only; insert a new version instead'
    using errcode = '55000';
end;
$$;

create trigger calendar_event_schedules_append_only
before update on public.calendar_event_schedules
for each row execute function public.reject_calendar_history_update();

create trigger calendar_event_source_records_append_only
before update on public.calendar_event_source_records
for each row execute function public.reject_calendar_history_update();

create trigger calendar_observations_append_only
before update on public.calendar_observations
for each row execute function public.reject_calendar_history_update();

create trigger calendar_observation_revisions_append_only
before update on public.calendar_observation_revisions
for each row execute function public.reject_calendar_history_update();

create trigger calendar_source_license_audit_append_only
before update or delete on public.calendar_source_license_audit
for each row execute function public.reject_calendar_history_update();

create trigger calendar_source_license_audit_no_truncate
before truncate on public.calendar_source_license_audit
for each statement execute function public.reject_calendar_history_update();

create function public.validate_calendar_observation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role public.calendar_observation_role;
  v_run public.calendar_ingestion_runs%rowtype;
  v_dataset public.calendar_source_datasets%rowtype;
  v_event_indicator uuid;
  v_schedule_reference_period text;
begin
  select * into v_run
  from public.calendar_ingestion_runs r
  where r.run_id = new.run_id
    and r.dataset_id = new.dataset_id
    and r.source_id = new.source_id;

  if not found
     or v_run.status <> 'succeeded'
     or v_run.run_mode not in ('scheduled_live', 'manual_live_test')
     or not v_run.response_evidence_verified
     or v_run.finished_at is null
     or v_run.records_seen < 1
     or v_run.records_persisted < 1
     or v_run.response_evidence->>'origin' is distinct from 'live'
     or v_run.response_evidence->>'bodySha256' !~ '^[a-f0-9]{64}$'
     or v_run.response_evidence->>'httpStatus' !~ '^2[0-9][0-9]$'
     or nullif(v_run.response_evidence->>'endpointUrl', '') is null
     or nullif(v_run.response_evidence->>'adapterVersion', '') is null
     or nullif(v_run.response_evidence->>'receivedAt', '') is null then
    raise exception 'Observation requires a successful, response-verified live ingestion run';
  end if;

  select * into v_dataset
  from public.calendar_source_datasets d
  where d.dataset_id = new.dataset_id and d.source_id = new.source_id;
  if not found
     or v_run.response_evidence->>'endpointUrl' is distinct from v_dataset.expected_endpoint_url then
    raise exception 'Observation run evidence does not match its exact dataset endpoint';
  end if;

  v_role := case new.observation_type
    when 'actual' then 'official'::public.calendar_observation_role
    when 'previous' then 'official'::public.calendar_observation_role
    when 'revised_previous' then 'official'::public.calendar_observation_role
    when 'consensus' then 'consensus'::public.calendar_observation_role
    when 'economiclab_forecast' then 'economiclab_forecast'::public.calendar_observation_role
  end;

  if not exists (
    select 1
    from public.calendar_indicator_sources cis
    where cis.indicator_id = new.indicator_id
      and cis.dataset_id = new.dataset_id
      and cis.source_id = new.source_id
      and cis.observation_role = v_role
  ) then
    raise exception 'Observation dataset is not registered for this indicator and observation type';
  end if;

  if new.event_id is not null then
    select e.indicator_id into v_event_indicator
    from public.calendar_events e
    where e.event_id = new.event_id;
    if v_event_indicator is distinct from new.indicator_id then
      raise exception 'Observation indicator does not match its event';
    end if;

    select es.reference_period into v_schedule_reference_period
    from public.calendar_event_schedules es
    join public.calendar_source_licenses l
      on l.dataset_id = es.dataset_id
     and l.is_current
     and l.revoked_at is null
     and l.storage_permission_status = 'approved'
     and l.public_display_permission_status = 'approved'
     and l.license_class = 'A'
     and l.api_redistribution_permission_status = 'approved'
     and l.verified_at is not null
     and l.verified_at <= now()
     and l.review_due_at >= current_date
     and (l.expires_at is null or l.expires_at > now())
    where es.event_id = new.event_id
    order by es.retrieved_at desc, es.schedule_version_id desc
    limit 1;
    if not found or new.reference_period is distinct from v_schedule_reference_period then
      raise exception 'Observation reference period does not match the event schedule';
    end if;
  end if;

  return new;
end;
$$;

create trigger calendar_observation_validate
before insert on public.calendar_observations
for each row execute function public.validate_calendar_observation();

create function public.validate_calendar_observation_revision()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_previous public.calendar_observations%rowtype;
  v_revised public.calendar_observations%rowtype;
begin
  select * into v_previous
  from public.calendar_observations
  where observation_id = new.previous_observation_id;
  select * into v_revised
  from public.calendar_observations
  where observation_id = new.revised_observation_id;

  if not found then
    raise exception 'Revision observations must exist';
  end if;
  if v_previous.indicator_id is distinct from v_revised.indicator_id
     or v_previous.event_id is distinct from v_revised.event_id
     or v_previous.dataset_id is distinct from v_revised.dataset_id
     or v_previous.source_id is distinct from v_revised.source_id
     or v_previous.source_observation_id is distinct from v_revised.source_observation_id
     or v_previous.observation_type is distinct from v_revised.observation_type
     or v_previous.reference_period is distinct from v_revised.reference_period
     or v_previous.observation_date is distinct from v_revised.observation_date then
    raise exception 'Revision rows must share event, indicator, source identity, type, date, and reference period';
  end if;
  if new.indicator_id is distinct from v_previous.indicator_id
     or new.dataset_id is distinct from v_previous.dataset_id
     or new.source_id is distinct from v_previous.source_id
     or new.source_observation_id is distinct from v_previous.source_observation_id
     or new.observation_type is distinct from v_previous.observation_type
     or new.reference_period is distinct from v_previous.reference_period then
    raise exception 'Revision metadata does not match its observation records';
  end if;
  if v_previous.value is not distinct from v_revised.value
     and v_previous.value_status = v_revised.value_status then
    raise exception 'Revision must record a changed value or availability status';
  end if;
  return new;
end;
$$;

create trigger calendar_observation_revision_validate
before insert on public.calendar_observation_revisions
for each row execute function public.validate_calendar_observation_revision();

create view public.calendar_dataset_health
with (security_invoker = false)
as
select
  d.dataset_id,
  d.source_id,
  d.dataset_status,
  coalesce(rights.permission_approved, false) as permission_approved,
  (
    d.dataset_status = 'operational'
    and d.last_success_at >= now() - make_interval(secs => d.freshness_interval_seconds)
    and coalesce(rights.permission_approved, false)
    and exists (
      select 1
      from public.calendar_ingestion_runs r
      where r.dataset_id = d.dataset_id
        and r.source_id = d.source_id
        and r.status = 'succeeded'
        and r.run_mode = 'scheduled_live'
        and r.response_evidence_verified
        and r.response_evidence->>'origin' = 'live'
        and r.records_seen > 0
        and r.records_persisted > 0
        and r.finished_at >= now() - make_interval(secs => d.freshness_interval_seconds)
        and r.run_id = (
          select latest.run_id
          from public.calendar_ingestion_runs latest
          where latest.dataset_id = d.dataset_id
            and latest.source_id = d.source_id
            and latest.run_mode = 'scheduled_live'
          order by latest.started_at desc, latest.run_id desc
          limit 1
        )
    )
  ) as operational
from public.calendar_source_datasets d
left join lateral (
  select
    l.license_id is not null
    and l.revoked_at is null
    and l.storage_permission_status = 'approved'
    and l.public_display_permission_status = 'approved'
    and l.license_class = 'A'
    and l.api_redistribution_permission_status = 'approved'
    and l.terms_url is not null
    and l.evidence_url is not null
    and l.evidence_note is not null
    and l.verified_at is not null
    and l.verified_at <= now()
    and l.verified_by is not null
    and l.review_due_at >= current_date
    and (l.expires_at is null or l.expires_at > now())
    and l.attribution_text is not null as permission_approved
  from public.calendar_source_licenses l
  where l.dataset_id = d.dataset_id and l.is_current
) rights on true;

create view public.api_calendar_sources
with (security_invoker = false)
as
select
  s.source_id,
  d.dataset_id,
  d.data_scope,
  d.dataset_kind,
  case
    when d.dataset_status = 'disabled' then 'disabled'
    when h.operational then 'operational'
    when d.dataset_status = 'operational' then 'stale'
    else d.dataset_status::text
  end as dataset_status,
  h.operational,
  d.last_success_at,
  d.freshness_interval_seconds,
  c.country_code,
  c.country_name,
  c.currency_code,
  s.publisher,
  s.source_role,
  s.official_url,
  s.access_method,
  s.update_frequency_note,
  s.rate_limit_note,
  l.terms_url,
  l.attribution_text,
  h.permission_approved
from public.calendar_source_datasets d
join public.calendar_dataset_health h using (dataset_id, source_id)
join public.calendar_sources s using (source_id)
join public.calendar_countries c using (country_code)
left join public.calendar_source_licenses l
  on l.dataset_id = d.dataset_id and l.is_current;

create view public.internal_calendar_dataset_permissions
with (security_invoker = false)
as
select
  s.source_id,
  d.dataset_id,
  d.dataset_status,
  d.expected_endpoint_url,
  d.adapter_version,
  l.license_class,
  l.storage_permission_status,
  l.public_display_permission_status,
  l.api_redistribution_permission_status,
  l.ai_use_permission_status,
  l.terms_url,
  l.evidence_url,
  l.evidence_note,
  l.evidence_recorded_at,
  l.reviewed_at,
  l.verified_at,
  l.verified_by,
  l.review_due_at,
  l.expires_at,
  l.attribution_text,
  l.revoked_at,
  l.revoked_by,
  l.revocation_reason
from public.calendar_source_datasets d
join public.calendar_sources s using (source_id)
left join public.calendar_source_licenses l
  on l.dataset_id = d.dataset_id and l.is_current;

create view public.api_calendar_countries
with (security_invoker = false)
as
select
  c.country_code,
  c.country_name,
  c.currency_code,
  c.display_timezone,
  exists (
    select 1
    from public.calendar_dataset_health h
    join public.calendar_sources s using (source_id)
    where s.country_code = c.country_code and h.operational
  ) as operational,
  (
    select max(d.last_success_at)
    from public.calendar_source_datasets d
    join public.calendar_sources s using (source_id)
    where s.country_code = c.country_code
  ) as last_source_success_at
from public.calendar_countries c;

create view public.api_calendar_indicators
with (security_invoker = false)
as
select
  i.indicator_id,
  i.stable_key,
  i.country_code,
  c.currency_code as currency,
  i.name,
  i.description,
  i.category,
  i.frequency,
  i.unit,
  i.reference_period_convention
from public.calendar_indicators i
join public.calendar_countries c using (country_code);

create view public.api_calendar_event_observations
with (security_invoker = false)
as
with current_schedules as (
  select distinct on (es.event_id)
    es.event_id,
    es.reference_period
  from public.calendar_event_schedules es
  join public.calendar_source_licenses l
    on l.dataset_id = es.dataset_id
   and l.is_current
   and l.revoked_at is null
   and l.storage_permission_status = 'approved'
   and l.public_display_permission_status = 'approved'
   and l.license_class = 'A'
   and l.api_redistribution_permission_status = 'approved'
   and l.verified_at is not null
   and l.verified_at <= now()
   and l.review_due_at >= current_date
   and (l.expires_at is null or l.expires_at > now())
  join public.calendar_ingestion_runs r
    on r.run_id = es.run_id
   and r.dataset_id = es.dataset_id
   and r.source_id = es.source_id
   and r.status = 'succeeded'
   and r.run_mode in ('scheduled_live', 'manual_live_test')
   and r.response_evidence_verified
   and r.records_seen > 0
   and r.records_persisted > 0
   and r.finished_at is not null
   and r.response_evidence->>'origin' = 'live'
   and r.response_evidence->>'bodySha256' ~ '^[a-f0-9]{64}$'
   and r.response_evidence->>'httpStatus' ~ '^2[0-9][0-9]$'
  order by es.event_id, es.retrieved_at desc, es.schedule_version_id desc
)
select distinct on (o.event_id, o.observation_type)
  o.event_id,
  o.indicator_id,
  o.observation_type,
  o.value,
  o.value_status,
  o.source_id,
  s.publisher as source_publisher,
  o.source_published_at,
  o.retrieved_at,
  o.reference_period,
  case
    when o.observation_type = 'consensus'
    then o.source_metadata->>'forecast_provider'
  end as forecast_provider,
  case
    when o.observation_type = 'economiclab_forecast'
    then o.source_metadata->>'forecast_model_id'
  end as forecast_model_id
from public.calendar_observations o
join public.calendar_ingestion_runs observation_run
  on observation_run.run_id = o.run_id
 and observation_run.dataset_id = o.dataset_id
 and observation_run.source_id = o.source_id
 and observation_run.status = 'succeeded'
 and observation_run.run_mode in ('scheduled_live', 'manual_live_test')
 and observation_run.response_evidence_verified
 and observation_run.records_seen > 0
 and observation_run.records_persisted > 0
 and observation_run.finished_at is not null
 and observation_run.response_evidence->>'origin' = 'live'
 and observation_run.response_evidence->>'bodySha256' ~ '^[a-f0-9]{64}$'
 and observation_run.response_evidence->>'httpStatus' ~ '^2[0-9][0-9]$'
join public.calendar_events e
  on e.event_id = o.event_id
 and e.indicator_id = o.indicator_id
join current_schedules cs
  on cs.event_id = e.event_id
 and cs.reference_period is not distinct from o.reference_period
join public.calendar_indicator_sources cis
  on cis.indicator_id = o.indicator_id
 and cis.dataset_id = o.dataset_id
 and cis.source_id = o.source_id
 and cis.is_primary
 and cis.observation_role = case
   when o.observation_type in ('actual', 'previous', 'revised_previous') then 'official'::public.calendar_observation_role
   when o.observation_type = 'consensus' then 'consensus'::public.calendar_observation_role
   else 'economiclab_forecast'::public.calendar_observation_role
 end
join public.calendar_source_licenses l
  on l.dataset_id = o.dataset_id
 and l.is_current
 and l.revoked_at is null
 and l.storage_permission_status = 'approved'
 and l.public_display_permission_status = 'approved'
 and l.license_class = 'A'
 and l.api_redistribution_permission_status = 'approved'
 and l.verified_at is not null
 and l.verified_at <= now()
 and l.review_due_at >= current_date
 and (l.expires_at is null or l.expires_at > now())
join public.calendar_sources s using (source_id)
order by o.event_id, o.observation_type, o.retrieved_at desc, o.observation_id desc;

create view public.api_calendar_events
with (security_invoker = false)
as
select
  e.event_id,
  e.country_code,
  c.country_name,
  c.currency_code as currency,
  e.indicator_id,
  e.event_name,
  e.description,
  e.category,
  e.impact,
  schedule.scheduled_date,
  schedule.scheduled_at_utc,
  schedule.source_scheduled_date,
  schedule.source_local_time,
  schedule.source_timezone,
  schedule.source_utc_offset,
  schedule.time_precision,
  schedule.event_status,
  schedule.reference_period,
  schedule.source_published_at as official_publication_timestamp,
  schedule.official_source_url,
  actual.value as actual,
  actual.value_status as actual_status,
  actual.source_id as actual_source_id,
  actual.source_publisher as actual_source_publisher,
  actual.source_published_at as actual_source_published_at,
  consensus.value as consensus_forecast,
  consensus.value_status as consensus_status,
  consensus.source_id as consensus_source_id,
  consensus.source_publisher as consensus_source_publisher,
  consensus.source_published_at as consensus_source_published_at,
  consensus.forecast_provider,
  previous.value as previous,
  previous.value_status as previous_status,
  previous.source_id as previous_source_id,
  previous.source_publisher as previous_source_publisher,
  previous.source_published_at as previous_source_published_at,
  revised.value as revised_previous,
  revised.value_status as revised_previous_status,
  revised.source_id as revised_previous_source_id,
  revised.source_publisher as revised_previous_source_publisher,
  revised.source_published_at as revised_previous_source_published_at,
  own_forecast.value as economiclab_forecast,
  own_forecast.value_status as economiclab_forecast_status,
  own_forecast.source_id as economiclab_forecast_source_id,
  own_forecast.source_publisher as economiclab_forecast_source_publisher,
  own_forecast.source_published_at as economiclab_forecast_source_published_at,
  own_forecast.forecast_model_id as economiclab_forecast_model_id,
  schedule.source_id,
  schedule.publisher as source_publisher,
  schedule.retrieved_at,
  schedule.schedule_version_id
from public.calendar_events e
join public.calendar_countries c using (country_code)
join public.calendar_source_licenses metadata_license
  on metadata_license.dataset_id = e.metadata_dataset_id
 and metadata_license.is_current
 and metadata_license.revoked_at is null
 and metadata_license.storage_permission_status = 'approved'
 and metadata_license.public_display_permission_status = 'approved'
 and metadata_license.license_class = 'A'
 and metadata_license.api_redistribution_permission_status = 'approved'
 and metadata_license.verified_at is not null
 and metadata_license.verified_at <= now()
 and metadata_license.review_due_at >= current_date
 and (metadata_license.expires_at is null or metadata_license.expires_at > now())
join lateral (
  select es.*, s.publisher
  from public.calendar_event_schedules es
  join public.calendar_sources s using (source_id)
  join public.calendar_source_licenses l
    on l.dataset_id = es.dataset_id
   and l.is_current
   and l.revoked_at is null
   and l.storage_permission_status = 'approved'
   and l.public_display_permission_status = 'approved'
   and l.license_class = 'A'
   and l.api_redistribution_permission_status = 'approved'
   and l.verified_at is not null
   and l.verified_at <= now()
   and l.review_due_at >= current_date
   and (l.expires_at is null or l.expires_at > now())
  join public.calendar_ingestion_runs r
    on r.run_id = es.run_id
   and r.dataset_id = es.dataset_id
   and r.source_id = es.source_id
   and r.status = 'succeeded'
   and r.run_mode in ('scheduled_live', 'manual_live_test')
   and r.response_evidence_verified
   and r.records_seen > 0
   and r.records_persisted > 0
   and r.finished_at is not null
   and r.response_evidence->>'origin' = 'live'
   and r.response_evidence->>'bodySha256' ~ '^[a-f0-9]{64}$'
   and r.response_evidence->>'httpStatus' ~ '^2[0-9][0-9]$'
  where es.event_id = e.event_id
  order by es.retrieved_at desc, es.schedule_version_id desc
  limit 1
) schedule on true
left join public.api_calendar_event_observations actual
  on actual.event_id = e.event_id and actual.observation_type = 'actual'
left join public.api_calendar_event_observations consensus
  on consensus.event_id = e.event_id and consensus.observation_type = 'consensus'
left join public.api_calendar_event_observations previous
  on previous.event_id = e.event_id and previous.observation_type = 'previous'
left join public.api_calendar_event_observations revised
  on revised.event_id = e.event_id and revised.observation_type = 'revised_previous'
left join public.api_calendar_event_observations own_forecast
  on own_forecast.event_id = e.event_id and own_forecast.observation_type = 'economiclab_forecast';

create view public.api_calendar_observations
with (security_invoker = false)
as
select
  o.observation_id,
  o.indicator_id,
  i.stable_key as indicator_key,
  o.event_id,
  o.dataset_id,
  o.source_id,
  s.publisher as source_publisher,
  o.source_observation_id,
  o.source_version,
  o.observation_type,
  o.observation_date,
  o.reference_period,
  o.value,
  o.unit,
  o.value_status,
  o.source_published_at,
  o.retrieved_at,
  case when o.observation_type = 'consensus'
    then o.source_metadata->>'forecast_provider' end as forecast_provider,
  case when o.observation_type = 'economiclab_forecast'
    then o.source_metadata->>'forecast_model_id' end as forecast_model_id
from public.calendar_observations o
join public.calendar_ingestion_runs r
  on r.run_id = o.run_id
 and r.dataset_id = o.dataset_id
 and r.source_id = o.source_id
 and r.status = 'succeeded'
 and r.run_mode in ('scheduled_live', 'manual_live_test')
 and r.response_evidence_verified
 and r.records_seen > 0
 and r.records_persisted > 0
 and r.finished_at is not null
 and r.response_evidence->>'origin' = 'live'
 and r.response_evidence->>'bodySha256' ~ '^[a-f0-9]{64}$'
 and r.response_evidence->>'httpStatus' ~ '^2[0-9][0-9]$'
join public.calendar_indicators i using (indicator_id)
join public.calendar_sources s using (source_id)
join public.calendar_source_licenses l
  on l.dataset_id = o.dataset_id
 and l.is_current
 and l.revoked_at is null
 and l.storage_permission_status = 'approved'
 and l.public_display_permission_status = 'approved'
 and l.license_class = 'A'
 and l.api_redistribution_permission_status = 'approved'
 and l.verified_at is not null
 and l.verified_at <= now()
 and l.review_due_at >= current_date
 and (l.expires_at is null or l.expires_at > now());

create view public.api_calendar_revisions
with (security_invoker = false)
as
select
  r.revision_id,
  r.indicator_id,
  i.stable_key as indicator_key,
  r.dataset_id,
  r.source_id,
  s.publisher as source_publisher,
  r.source_observation_id,
  revised.observation_type,
  old.observation_date,
  old.reference_period,
  old.value as previous_value,
  revised.value as revised_value,
  old.unit,
  r.revision_timestamp,
  r.revision_reason,
  revised.retrieved_at
from public.calendar_observation_revisions r
join public.calendar_indicators i using (indicator_id)
join public.calendar_sources s using (source_id)
join public.calendar_observations old
  on old.observation_id = r.previous_observation_id
join public.calendar_observations revised
  on revised.observation_id = r.revised_observation_id
join public.api_calendar_observations old_public
  on old_public.observation_id = old.observation_id
join public.api_calendar_observations revised_public
  on revised_public.observation_id = revised.observation_id
join public.calendar_source_licenses l
  on l.dataset_id = r.dataset_id
 and l.is_current
 and l.revoked_at is null
 and l.storage_permission_status = 'approved'
 and l.public_display_permission_status = 'approved'
 and l.license_class = 'A'
 and l.api_redistribution_permission_status = 'approved'
 and l.verified_at is not null
 and l.verified_at <= now()
 and l.review_due_at >= current_date
 and (l.expires_at is null or l.expires_at > now());

create view public.api_calendar_status
with (security_invoker = false)
as
select
  (select count(*) from public.calendar_countries) as registered_countries,
  (select count(*) from public.calendar_sources) as registered_sources,
  (select count(*) from public.calendar_source_datasets) as registered_datasets,
  (select count(*) from public.calendar_dataset_health where operational) as operational_datasets,
  (select count(*) from public.api_calendar_events) as event_count,
  (select count(*) from public.calendar_indicators) as indicator_count,
  (select max(d.last_success_at)
   from public.calendar_source_datasets d
   join public.calendar_dataset_health h using (dataset_id, source_id)
   where h.permission_approved and d.last_success_at is not null) as last_successful_ingestion_at,
  now() as checked_at;

create function public.ingest_calendar_schedule(
  p_dataset_id text,
  p_records jsonb,
  p_attempt integer,
  p_run_mode public.calendar_run_mode,
  p_run_evidence jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_dataset public.calendar_source_datasets%rowtype;
  v_source public.calendar_sources%rowtype;
  v_license public.calendar_source_licenses%rowtype;
  v_response_bytes bytea;
  v_run_evidence jsonb;
  v_run_id uuid;
  v_record jsonb;
  v_event_id uuid;
  v_indicator_id uuid;
  v_hash text;
  v_seen integer := 0;
  v_inserted integer := 0;
  v_changed integer := 0;
  v_unchanged integer := 0;
  v_record_count integer;
  v_schedule_count integer;
  v_prior_scheduled_runs integer;
  v_next_status public.calendar_dataset_status;
begin
  if p_run_mode = 'fixture' then
    raise exception 'Fixture ingestion is not accepted by the live calendar ingestion RPC';
  end if;
  if p_run_mode not in ('scheduled_live', 'manual_live_test') then
    raise exception 'Unsupported calendar ingestion mode';
  end if;
  if p_attempt is null or p_attempt < 1 then
    raise exception 'Attempt must be positive';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception 'Invalid ingestion record batch';
  end if;
  v_record_count := jsonb_array_length(p_records);
  if v_record_count = 0 then
    raise exception 'Empty ingestion cannot establish source health';
  end if;
  if v_record_count > 10000 then
    raise exception 'Ingestion batch exceeds the maximum record count';
  end if;

  select * into v_dataset
  from public.calendar_source_datasets
  where dataset_id = p_dataset_id
  for update;
  if not found then
    raise exception 'Dataset is not registered';
  end if;
  if v_dataset.dataset_status = 'disabled' then
    raise exception 'Ingestion from a disabled dataset is forbidden';
  end if;
  if v_dataset.dataset_status not in ('implemented', 'live_tested', 'operational') then
    raise exception 'Dataset connector has not been implemented';
  end if;
  if v_dataset.dataset_kind = 'registry_only'
     or not v_dataset.can_create_events
     or not v_dataset.can_set_canonical_metadata then
    raise exception 'Dataset is not authorized to create canonical calendar events';
  end if;
  select * into v_source
  from public.calendar_sources
  where source_id = v_dataset.source_id;

  select * into v_license
  from public.calendar_source_licenses
  where dataset_id = p_dataset_id and is_current
  for share;
  if not found
     or v_license.revoked_at is not null
     or v_license.storage_permission_status <> 'approved'
     or v_license.public_display_permission_status <> 'approved'
     or v_license.license_class <> 'A'
     or v_license.api_redistribution_permission_status <> 'approved'
     or v_license.terms_url is null
     or v_license.evidence_url is null
     or v_license.verified_at is null
     or v_license.verified_at > now()
     or v_license.verified_by is null
     or v_license.review_due_at < current_date
     or (v_license.expires_at is not null and v_license.expires_at <= now()) then
    raise exception 'Exact dataset permissions and current evidence do not authorize ingestion';
  end if;

  if p_run_evidence is null
     or p_run_evidence->>'origin' is distinct from 'live'
     or p_run_evidence->>'endpointUrl' is distinct from v_dataset.expected_endpoint_url
     or nullif(p_run_evidence->>'httpStatus', '') is null
     or nullif(p_run_evidence->>'httpStatus', '')::integer not between 200 and 299
     or nullif(p_run_evidence->>'recordCount', '')::integer is distinct from v_record_count
     or p_run_evidence->>'adapterVersion' is distinct from v_dataset.adapter_version
     or p_run_evidence->>'bodySha256' is null
     or p_run_evidence->>'bodySha256' !~ '^[a-f0-9]{64}$'
     or p_run_evidence->>'responseBodyBase64' is null
     or length(p_run_evidence->>'responseBodyBase64') > 6990508
     or p_run_evidence->>'receivedAt' is null
     or (p_run_evidence->>'receivedAt')::timestamptz > now() + interval '5 minutes'
     or (p_run_evidence->>'receivedAt')::timestamptz < now() - interval '30 minutes' then
    raise exception 'Live response evidence is missing, invalid, stale, or mismatched';
  end if;

  begin
    v_response_bytes := decode(p_run_evidence->>'responseBodyBase64', 'base64');
  exception
    when invalid_parameter_value then
      raise exception 'Live response body evidence is not valid base64';
  end;
  if v_response_bytes is null
     or octet_length(v_response_bytes) not between 1 and 5242880
     or encode(public.calendar_sha256(v_response_bytes), 'hex')
          is distinct from p_run_evidence->>'bodySha256' then
    raise exception 'Live response body hash does not match the supplied response bytes';
  end if;
  v_run_evidence := p_run_evidence - 'responseBodyBase64';

  select count(*) into v_prior_scheduled_runs
  from public.calendar_ingestion_runs r
  where r.dataset_id = p_dataset_id
    and r.status = 'succeeded'
    and r.run_mode = 'scheduled_live'
    and r.response_evidence_verified
    and r.response_evidence->>'origin' = 'live'
    and r.records_seen > 0
    and r.records_persisted > 0
    and r.finished_at >= now() - make_interval(secs => v_dataset.freshness_interval_seconds);

  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, attempt, response_evidence, started_at
  )
  values (
    p_dataset_id, v_dataset.source_id, p_run_mode, p_attempt, v_run_evidence,
    clock_timestamp()
  )
  returning run_id into v_run_id;

  for v_record in select value from jsonb_array_elements(p_records)
  loop
    if v_record->>'sourceId' is distinct from v_dataset.source_id
       or v_record->>'datasetId' is distinct from p_dataset_id then
      raise exception 'Record source or dataset does not match the authorized dataset';
    end if;
    if nullif(v_record->>'sourceEventId', '') is null
       or nullif(v_record->>'name', '') is null then
      raise exception 'Record is missing its source identity or name';
    end if;
    if v_record->>'countryCode' is distinct from v_source.country_code then
      raise exception 'Record country does not match the registered source';
    end if;
    if not exists (
      select 1 from public.calendar_countries c
      where c.country_code = v_record->>'countryCode'
        and c.currency_code = v_record->>'currency'
    ) then
      raise exception 'Record country and currency do not match the country registry';
    end if;
    if (v_record->>'scheduledDate')::date is null then
      raise exception 'Record has no scheduled date';
    end if;

    v_seen := v_seen + 1;
    v_hash := encode(
      public.calendar_sha256(
        convert_to(
          (v_record - 'retrievedAt' - 'sourceRawRecord')::text
          || coalesce(v_record->'sourceRawRecord', '{}'::jsonb)::text,
          'UTF8'
        )
      ),
      'hex'
    );
    v_indicator_id := nullif(v_record->>'indicatorId', '')::uuid;

    select i.event_id into v_event_id
    from public.calendar_event_source_identities i
    where i.dataset_id = p_dataset_id
      and i.source_event_id = v_record->>'sourceEventId';

    if v_event_id is null then
      if not v_dataset.can_create_events or not v_dataset.can_set_canonical_metadata then
        raise exception 'Dataset authority does not permit canonical event creation';
      end if;
      if v_indicator_id is not null and not exists (
        select 1 from public.calendar_indicators i
        where i.indicator_id = v_indicator_id
          and i.country_code = v_source.country_code
      ) then
        raise exception 'Event indicator is not registered for the source country';
      end if;
      insert into public.calendar_events (
        canonical_key, country_code, indicator_id, event_name, description,
        category, impact, metadata_dataset_id
      )
      values (
        p_dataset_id || ':' || (v_record->>'sourceEventId'),
        v_source.country_code,
        v_indicator_id,
        v_record->>'name',
        nullif(v_record->>'description', ''),
        coalesce(nullif(v_record->>'category', ''), 'other'),
        coalesce(nullif(v_record->>'impact', ''), 'unknown'),
        p_dataset_id
      )
      on conflict (canonical_key) do nothing
      returning event_id into v_event_id;
      if v_event_id is null then
        select e.event_id into v_event_id
        from public.calendar_events e
        where e.canonical_key = p_dataset_id || ':' || (v_record->>'sourceEventId')
          and e.metadata_dataset_id = p_dataset_id;
        if v_event_id is null then
          raise exception 'Canonical event identity conflicts with another metadata authority';
        end if;
      else
        v_inserted := v_inserted + 1;
      end if;
      insert into public.calendar_event_source_identities (
        dataset_id, source_id, source_event_id, event_id
      )
      values (
        p_dataset_id, v_dataset.source_id, v_record->>'sourceEventId', v_event_id
      );
    else
      if not exists (
        select 1 from public.calendar_event_source_identities i
        where i.dataset_id = p_dataset_id
          and i.source_id = v_dataset.source_id
          and i.source_event_id = v_record->>'sourceEventId'
          and i.event_id = v_event_id
      ) then
        raise exception 'Existing event identity does not match the authorized source';
      end if;
      update public.calendar_event_source_identities
      set last_seen_at = now()
      where dataset_id = p_dataset_id
        and source_event_id = v_record->>'sourceEventId';
    end if;

    insert into public.calendar_event_source_records (
      dataset_id, source_id, source_event_id, event_id, run_id, payload_hash,
      raw_payload, normalized_payload, retrieved_at
    )
    values (
      p_dataset_id,
      v_dataset.source_id,
      v_record->>'sourceEventId',
      v_event_id,
      v_run_id,
      v_hash,
      coalesce(v_record->'sourceRawRecord', v_record),
      v_record - 'sourceRawRecord',
      coalesce((v_record->>'retrievedAt')::timestamptz, now())
    )
    on conflict (dataset_id, source_event_id, payload_hash) do nothing;

    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      source_scheduled_date, scheduled_date, scheduled_at_utc,
      source_local_time, source_timezone, source_utc_offset,
      time_precision, event_status, reference_period, source_published_at,
      official_source_url, payload_hash, retrieved_at
    )
    values (
      v_event_id,
      p_dataset_id,
      v_dataset.source_id,
      v_record->>'sourceEventId',
      v_run_id,
      nullif(v_record->>'sourceScheduledDate', '')::date,
      (v_record->>'scheduledDate')::date,
      nullif(v_record->>'scheduledAtUtc', '')::timestamptz,
      nullif(v_record->>'sourceLocalTime', ''),
      nullif(v_record->>'sourceTimezone', ''),
      nullif(v_record->>'sourceUtcOffset', ''),
      coalesce(v_record->>'timePrecision', 'unknown'),
      coalesce(v_record->>'eventStatus', 'unknown'),
      nullif(v_record->>'referencePeriod', ''),
      nullif(v_record->>'sourcePublishedAt', '')::timestamptz,
      nullif(v_record->>'officialSourceUrl', ''),
      v_hash,
      coalesce((v_record->>'retrievedAt')::timestamptz, now())
    )
    on conflict (dataset_id, source_event_id, payload_hash) do nothing;
    get diagnostics v_schedule_count = row_count;
    if v_schedule_count = 1 then
      v_changed := v_changed + 1;
    else
      v_unchanged := v_unchanged + 1;
    end if;
  end loop;

  v_next_status := v_dataset.dataset_status;
  if v_dataset.dataset_status = 'implemented' then
    v_next_status := 'live_tested';
  elsif v_dataset.dataset_status = 'live_tested'
        and p_run_mode = 'scheduled_live'
        and v_prior_scheduled_runs >= 1 then
    v_next_status := 'operational';
  elsif v_dataset.dataset_status = 'live_tested'
        and p_run_mode = 'scheduled_live' then
    v_next_status := 'live_tested';
  end if;

  update public.calendar_source_datasets
  set dataset_status = v_next_status,
      live_tested_at = coalesce(live_tested_at, clock_timestamp()),
      last_success_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where dataset_id = p_dataset_id;

  update public.calendar_ingestion_runs
  set status = 'succeeded',
      response_evidence_verified = true,
      finished_at = clock_timestamp(),
      records_seen = v_seen,
      records_inserted = v_inserted,
      records_changed = v_changed,
      records_unchanged = v_unchanged,
      records_persisted = v_seen
  where run_id = v_run_id;

  return jsonb_build_object(
    'runId', v_run_id,
    'status', 'succeeded',
    'datasetStatus', v_next_status,
    'recordsSeen', v_seen,
    'recordsChanged', v_changed,
    'recordsUnchanged', v_unchanged
  );
end;
$$;

create function public.record_calendar_ingestion_failure(
  p_dataset_id text,
  p_error_code text,
  p_message text,
  p_attempt integer,
  p_retry_after_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_dataset public.calendar_source_datasets%rowtype;
  v_source_id text;
  v_run_id uuid;
  v_retry_at timestamptz;
begin
  select * into v_dataset
  from public.calendar_source_datasets
  where dataset_id = p_dataset_id
  for update;
  if not found then
    raise exception 'Dataset is not registered';
  end if;
  if v_dataset.dataset_status = 'disabled' then
    raise exception 'Disabled dataset cannot record ingestion failures';
  end if;
  v_source_id := v_dataset.source_id;
  v_retry_at := clock_timestamp() + make_interval(secs => greatest(0, p_retry_after_seconds));
  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at,
    error_count, next_retry_at
  )
  values (
    p_dataset_id, v_source_id, 'scheduled_live', 'failed',
    greatest(1, p_attempt), clock_timestamp(), clock_timestamp(), 1, v_retry_at
  )
  returning run_id into v_run_id;

  insert into public.calendar_ingestion_errors (
    run_id, dataset_id, source_id, error_code, message, retryable, attempt, next_retry_at
  )
  values (
    v_run_id, p_dataset_id, v_source_id, p_error_code, left(p_message, 500),
    true, greatest(1, p_attempt), v_retry_at
  );
  return jsonb_build_object('runId', v_run_id, 'status', 'failed');
end;
$$;

create function public.purge_calendar_dataset(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_request public.calendar_data_deletion_requests%rowtype;
  v_audit public.calendar_data_deletion_audit%rowtype;
  v_dataset public.calendar_source_datasets%rowtype;
  v_event_ids uuid[];
  v_deleted_source_records integer;
  v_deleted_schedules integer;
  v_deleted_observations integer;
  v_deleted_revisions integer;
  v_deleted_events integer;
  v_deleted_event_identities integer;
  v_deleted_indicator_sources integer;
  v_deleted_quality_checks integer;
  v_deleted_ingestion_errors integer;
  v_deleted_ingestion_runs integer;
begin
  select * into v_request
  from public.calendar_data_deletion_requests
  where request_id = p_request_id
  for update;
  if not found then
    raise exception 'Only an approved deletion request can be executed';
  end if;
  if v_request.status = 'completed' then
    select * into v_audit
    from public.calendar_data_deletion_audit
    where request_id = p_request_id;
    if found then
      return jsonb_build_object(
        'status', 'already_completed',
        'auditRetained', true,
        'sourceRecordsDeleted', v_audit.deleted_source_records,
        'schedulesDeleted', v_audit.deleted_schedules,
        'observationsDeleted', v_audit.deleted_observations,
        'revisionsDeleted', v_audit.deleted_revisions,
        'eventsDeleted', v_audit.deleted_events,
        'eventIdentitiesDeleted', v_audit.deleted_event_identities,
        'indicatorSourcesDeleted', v_audit.deleted_indicator_sources,
        'qualityChecksDeleted', v_audit.deleted_quality_checks,
        'ingestionErrorsDeleted', v_audit.deleted_ingestion_errors,
        'ingestionRunsDeleted', v_audit.deleted_ingestion_runs
      );
    end if;
    return jsonb_build_object(
      'status', 'already_completed',
      'auditRetained', false
    );
  end if;
  if v_request.status <> 'approved' then
    raise exception 'Only an approved deletion request can be executed';
  end if;
  if v_request.dataset_id is null then
    raise exception 'Approved deletion request has no dataset scope';
  end if;

  select * into v_dataset
  from public.calendar_source_datasets
  where dataset_id = v_request.dataset_id
  for update;
  if not found then
    raise exception 'Dataset registry entry is missing';
  end if;

  select array_agg(owned_events.event_id) into v_event_ids
  from (
    select i.event_id
    from public.calendar_event_source_identities i
    where i.dataset_id = v_request.dataset_id
    union
    select e.event_id
    from public.calendar_events e
    where e.metadata_dataset_id = v_request.dataset_id
  ) owned_events;

  if v_event_ids is not null and exists (
    select 1 from public.calendar_event_source_identities i
    where i.event_id = any(v_event_ids) and i.dataset_id <> v_request.dataset_id
  ) then
    raise exception 'Shared event identities must be reconciled before dataset deletion';
  end if;
  if v_event_ids is not null and exists (
    select 1 from public.calendar_observations o
    where o.event_id = any(v_event_ids) and o.dataset_id <> v_request.dataset_id
  ) then
    raise exception 'Other-dataset observations must be reconciled before event deletion';
  end if;

  delete from public.calendar_data_quality_checks q
  where q.dataset_id = v_request.dataset_id
     or q.event_id = any(v_event_ids)
     or q.observation_id in (
       select o.observation_id
       from public.calendar_observations o
       where o.dataset_id = v_request.dataset_id
     );
  get diagnostics v_deleted_quality_checks = row_count;

  delete from public.calendar_observation_revisions
  where dataset_id = v_request.dataset_id
     or previous_observation_id in (
       select o.observation_id
       from public.calendar_observations o
       where o.dataset_id = v_request.dataset_id
     )
     or revised_observation_id in (
       select o.observation_id
       from public.calendar_observations o
       where o.dataset_id = v_request.dataset_id
     );
  get diagnostics v_deleted_revisions = row_count;

  delete from public.calendar_observations
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_observations = row_count;

  delete from public.calendar_event_schedules
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_schedules = row_count;

  delete from public.calendar_event_source_records
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_source_records = row_count;

  delete from public.calendar_event_source_identities
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_event_identities = row_count;

  if v_event_ids is not null then
    delete from public.calendar_events
    where event_id = any(v_event_ids)
      and metadata_dataset_id = v_request.dataset_id;
    get diagnostics v_deleted_events = row_count;
  else
    v_deleted_events := 0;
  end if;

  delete from public.calendar_indicator_sources
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_indicator_sources = row_count;

  delete from public.calendar_ingestion_errors
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_ingestion_errors = row_count;

  delete from public.calendar_ingestion_runs
  where dataset_id = v_request.dataset_id;
  get diagnostics v_deleted_ingestion_runs = row_count;

  delete from public.calendar_data_deletion_audit a
  using public.calendar_data_deletion_requests r
  where a.request_id = r.request_id
    and r.dataset_id = v_request.dataset_id
    and not r.audit_retention_permitted;

  update public.calendar_data_deletion_requests
  set status = case when status = 'approved' then 'denied' else status end,
      dataset_id = null,
      requested_by = null,
      reason = null,
      retention_basis = null,
      approved_by = null,
      approved_at = null,
      denied_reason = null
  where dataset_id = v_request.dataset_id
    and request_id <> p_request_id
    and not audit_retention_permitted;

  update public.calendar_source_datasets
  set dataset_status = 'disabled',
      last_success_at = null,
      updated_at = now()
  where dataset_id = v_request.dataset_id;

  if v_request.audit_retention_permitted then
    insert into public.calendar_data_deletion_audit (
      request_id, dataset_id, completed_by, deleted_source_records,
      deleted_schedules, deleted_observations, deleted_revisions,
      deleted_events, deleted_event_identities, deleted_indicator_sources,
      deleted_quality_checks,
      deleted_ingestion_errors, deleted_ingestion_runs, retention_basis
    )
    values (
      p_request_id, v_request.dataset_id, session_user::text, v_deleted_source_records,
      v_deleted_schedules, v_deleted_observations, v_deleted_revisions,
      v_deleted_events, v_deleted_event_identities, v_deleted_indicator_sources,
      v_deleted_quality_checks,
      v_deleted_ingestion_errors, v_deleted_ingestion_runs, v_request.retention_basis
    );
  end if;

  update public.calendar_data_deletion_requests
  set status = 'completed',
      completed_at = now(),
      dataset_id = case when audit_retention_permitted then dataset_id else null end,
      requested_by = case when audit_retention_permitted then requested_by else null end,
      reason = case when audit_retention_permitted then reason else null end,
      retention_basis = case when audit_retention_permitted then retention_basis else null end,
      approved_by = case when audit_retention_permitted then approved_by else null end,
      denied_reason = case when audit_retention_permitted then denied_reason else null end
  where request_id = p_request_id;

  return jsonb_build_object(
    'status', 'completed',
    'sourceRecordsDeleted', v_deleted_source_records,
    'schedulesDeleted', v_deleted_schedules,
    'observationsDeleted', v_deleted_observations,
    'revisionsDeleted', v_deleted_revisions,
    'eventIdentitiesDeleted', v_deleted_event_identities,
    'indicatorSourcesDeleted', v_deleted_indicator_sources,
    'qualityChecksDeleted', v_deleted_quality_checks,
    'ingestionErrorsDeleted', v_deleted_ingestion_errors,
    'ingestionRunsDeleted', v_deleted_ingestion_runs,
    'eventsDeleted', v_deleted_events,
    'auditRetained', v_request.audit_retention_permitted
  );
end;
$$;

insert into public.calendar_countries (country_code, country_name, currency_code, display_timezone)
values
  ('US', 'United States', 'USD', 'America/New_York'),
  ('EA', 'Euro area', 'EUR', 'Europe/Brussels'),
  ('GB', 'United Kingdom', 'GBP', 'Europe/London'),
  ('JP', 'Japan', 'JPY', 'Asia/Tokyo'),
  ('CN', 'China', 'CNY', 'Asia/Shanghai'),
  ('CA', 'Canada', 'CAD', 'America/Toronto'),
  ('AU', 'Australia', 'AUD', 'Australia/Sydney'),
  ('NZ', 'New Zealand', 'NZD', 'Pacific/Auckland'),
  ('CH', 'Switzerland', 'CHF', 'Europe/Zurich'),
  ('ZA', 'South Africa', 'ZAR', 'Africa/Johannesburg');

insert into public.calendar_sources (
  source_id, country_code, publisher, source_role, official_url, access_method,
  authentication, update_frequency_note, rate_limit_note, evidence_status
)
values
  ('us.fred-alfred', 'US', 'Federal Reserve Bank of St. Louis — FRED/ALFRED', 'Series observations and vintages', 'https://fred.stlouisfed.org/docs/api/fred/', 'REST API', 'Registered API key required', 'Series-specific; inspect release metadata', 'Not verified in reviewed API docs', 'documented'),
  ('us.bea', 'US', 'U.S. Bureau of Economic Analysis', 'National accounts, prices, income, release schedule', 'https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf', 'REST API and official release-date JSON', '36-character BEA UserID required for API data', 'Dataset/release-specific', 'Not verified in reviewed docs', 'documented'),
  ('us.bls', 'US', 'U.S. Bureau of Labor Statistics', 'Prices and labor statistics', 'https://www.bls.gov/developers/', 'REST API and official release calendar', 'API v2 registration/key applies to higher-volume use; exact entitlement needs confirmation', 'Series/release-specific', 'Not verified in reviewed docs', 'partial'),
  ('us.census', 'US', 'U.S. Census Bureau', 'Trade, retail, housing and business statistics', 'https://www.census.gov/data/developers/guidance/api-user-guide.html', 'REST API', 'API key required for higher-volume requests; unkeyed access is limited', 'Dataset-specific', 'Not verified in reviewed docs', 'documented'),
  ('us.federal-reserve', 'US', 'Board of Governors of the Federal Reserve System', 'Monetary policy releases and statistics', 'https://www.federalreserve.gov/data.htm', 'Official downloads, release calendar, and FOMC pages; no general API verified', 'No API auth model verified', 'Release-specific', 'Not applicable / not verified', 'partial'),
  ('ea.eurostat', 'EA', 'Eurostat', 'Euro-area and EU statistical releases', 'https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-getting-started', 'REST and SDMX APIs', 'Public access; no key documented for reviewed API', 'Dataset-specific; database refreshes twice daily', 'Not verified in reviewed docs', 'documented'),
  ('ea.ecb', 'EA', 'European Central Bank', 'Monetary policy and financial statistics', 'https://data-api.ecb.europa.eu/service/', 'SDMX REST API', 'Public endpoint; no key indicated in reviewed examples', 'Series-specific', 'Not verified in reviewed docs', 'documented'),
  ('gb.ons', 'GB', 'Office for National Statistics', 'National statistics and release calendar', 'https://developer.ons.gov.uk/', 'Beta REST API and official release-calendar RSS', 'No key documented for beta API', 'Dataset/release-specific', 'Not verified in reviewed docs', 'partial'),
  ('gb.bank-of-england', 'GB', 'Bank of England', 'Monetary policy and statistics', 'https://www.bankofengland.co.uk/boeapps/database/', 'Official database/downloadable tables; general API not verified', 'No API auth model verified', 'Regular daily update indicated; series vary', 'Not verified', 'partial'),
  ('jp.estat', 'JP', 'Japan e-Stat Government Statistics Portal', 'Statistics Bureau and cross-agency statistics', 'https://www.e-stat.go.jp/api/api/index.php/en/api-info/api-guide', 'REST API', 'Account registration and application ID required', 'Dataset-specific', 'FAQ states no current request-frequency limit', 'documented'),
  ('jp.statistics-bureau', 'JP', 'Statistics Bureau of Japan', 'CPI, labor and population statistics', 'https://www.stat.go.jp/english/data/', 'Official publications; e-Stat is supported API route', 'e-Stat application ID for API data', 'Release-specific', 'Dataset-specific limits not verified', 'partial'),
  ('jp.cabinet-office', 'JP', 'Cabinet Office — Economic and Social Research Institute', 'National accounts and GDP', 'https://www.esri.cao.go.jp/en/sna/menu.html', 'Official publications/download pages; API not verified', 'No API auth model verified', 'Release-specific', 'Not verified', 'partial'),
  ('jp.bank-of-japan', 'JP', 'Bank of Japan', 'Monetary policy, prices and financial statistics', 'https://www.boj.or.jp/en/statistics/', 'Statistics pages, RSS, time-series search; general API not verified', 'No API auth model verified', 'Release/series-specific', 'Not verified', 'partial'),
  ('cn.nbs', 'CN', 'National Bureau of Statistics of China', 'National statistics and release calendar', 'https://www.stats.gov.cn/english/PressRelease/', 'Official release calendar/publications; public API not verified', 'No API auth model verified', 'Release-specific', 'Not verified', 'partial'),
  ('cn.pbc', 'CN', 'People''s Bank of China', 'Monetary policy and financial statistics', 'https://www.pbc.gov.cn/en/', 'Official website/publications; public API not verified', 'No API auth model verified', 'Release-specific', 'Not verified', 'unverified'),
  ('ca.statcan', 'CA', 'Statistics Canada', 'National statistical releases and observations', 'https://www.statcan.gc.ca/en/developers/wds/user-guide', 'Web Data Service and SDMX REST', 'Public access; no key required in reviewed WDS guide', 'Changed-series lists available on business days', 'Not verified in reviewed docs', 'documented'),
  ('ca.bank-of-canada', 'CA', 'Bank of Canada', 'Monetary policy and financial/economic series', 'https://www.bankofcanada.ca/valet/docs', 'Valet REST API', 'Public endpoint; no key indicated in observed response', 'Series-specific; observed endpoint returned daily business data', 'Not verified in reviewed docs', 'documented'),
  ('au.abs', 'AU', 'Australian Bureau of Statistics', 'National accounts, prices, labor and population', 'https://www.abs.gov.au/statistics/application-programming-interfaces-apis', 'ABS Data API / machine-to-machine access documented', 'Authentication and current quotas need verification', 'Dataset-specific', 'Not verified', 'partial'),
  ('au.rba', 'AU', 'Reserve Bank of Australia', 'Monetary policy and financial statistics', 'https://www.rba.gov.au/statistics/', 'Official statistical tables/downloads; API not verified', 'No API auth model verified', 'Table-specific; revisions/withdrawals may occur', 'Not verified', 'partial'),
  ('nz.stats-nz', 'NZ', 'Stats NZ', 'National statistics and release publications', 'https://www.stats.govt.nz/', 'Official CSV/download hub; API not verified', 'No API auth model verified', 'Dataset/release-specific', 'Not verified', 'partial'),
  ('nz.reserve-bank', 'NZ', 'Reserve Bank of New Zealand', 'Monetary policy and financial statistics', 'https://www.rbnz.govt.nz/statistics', 'Official statistics pages; public API not verified', 'No API auth model verified', 'Series/release-specific', 'Not verified', 'blocked'),
  ('ch.fso', 'CH', 'Swiss Federal Statistical Office', 'National statistical releases and observations', 'https://www.pxweb.bfs.admin.ch/api/v1/en', 'PxWeb API; public catalogue endpoint responded', 'Public access observed; dataset-level auth not indicated', 'Dataset-specific', 'Not verified', 'partial'),
  ('ch.snb', 'CH', 'Swiss National Bank', 'Monetary policy and financial statistics', 'https://data.snb.ch/en', 'Official data portal; public API documentation not verified', 'No API auth model verified', 'Series-specific', 'Not verified', 'partial'),
  ('za.statssa', 'ZA', 'Statistics South Africa', 'National accounts, prices, labor and population', 'https://www.statssa.gov.za/', 'Official publications/download portal; public API not verified', 'No API auth model verified', 'Release-specific', 'Not verified', 'blocked'),
  ('za.sarb', 'ZA', 'South African Reserve Bank', 'Monetary policy and economic/financial statistics', 'https://www.resbank.co.za/en/home/what-we-do/statistics', 'Official statistics pages/downloads; public API not verified', 'No API auth model verified', 'Series/release-specific', 'Not verified', 'partial'),
  ('za.national-treasury', 'ZA', 'National Treasury of South Africa', 'Budget and fiscal publications', 'https://www.treasury.gov.za/', 'Official publications; public API not verified', 'No API auth model verified', 'Publication-specific', 'Not verified', 'partial');

insert into public.calendar_source_datasets (
  dataset_id, source_id, data_scope, dataset_kind, expected_endpoint_url,
  dataset_status, adapter_version, adapter_implemented_at,
  freshness_interval_seconds, can_create_events, can_set_canonical_metadata
)
select
  case when source_id = 'us.bea'
    then 'us.bea.release_schedule'
    else source_id || '.registry'
  end,
  source_id,
  case when source_id = 'us.bea'
    then 'BEA published release-date schedule JSON'
    else 'Registry placeholder only; no dataset scope is approved for ingestion'
  end,
  case when source_id = 'us.bea'
    then 'release_schedule'::public.calendar_dataset_kind
    else 'registry_only'::public.calendar_dataset_kind
  end,
  case when source_id = 'us.bea'
    then 'https://apps.bea.gov/API/signup/release_dates.json'
    else null
  end,
  case when source_id = 'us.bea'
    then 'implemented'::public.calendar_dataset_status
    else 'registered'::public.calendar_dataset_status
  end,
  case when source_id = 'us.bea' then 'bea-release-schedule-v1' else null end,
  case when source_id = 'us.bea' then '2026-12-04T00:00:00Z'::timestamptz else null end,
  case when source_id = 'us.bea' then 86400 else 86400 end,
  source_id = 'us.bea',
  source_id = 'us.bea'
from public.calendar_sources;

insert into public.calendar_source_licenses (
  dataset_id, license_version, license_class, storage_permission_status,
  public_display_permission_status, api_redistribution_permission_status,
  ai_use_permission_status, terms_url, evidence_url, evidence_note,
  reviewed_at, review_due_at, attribution_text
)
select
  d.dataset_id,
  'initial-review-2026-12-04',
  'C',
  'unresolved',
  case
    when s.source_id in ('ea.ecb', 'gb.bank-of-england', 'jp.estat', 'ca.statcan', 'ca.bank-of-canada')
      then 'conditional'::public.calendar_permission_status
    else 'unresolved'::public.calendar_permission_status
  end,
  'unresolved',
  'unresolved',
  case s.source_id
    when 'us.fred-alfred' then 'https://fred.stlouisfed.org/legal/'
    when 'ea.ecb' then 'https://www.ecb.europa.eu/services/disclaimer/html/index.en.html'
    when 'gb.bank-of-england' then 'https://www.bankofengland.co.uk/terms'
    when 'jp.estat' then 'https://www.e-stat.go.jp/en/terms-of-use'
    when 'ca.statcan' then 'https://open.canada.ca/en/open-government-licence-canada'
    when 'ca.bank-of-canada' then 'https://www.bankofcanada.ca/terms/'
    else null
  end,
  s.official_url,
  'Initial technical source review only; this record is not a legal grant or commercial redistribution approval.',
  date '2026-12-04',
  date '2027-03-04',
  null
from public.calendar_sources s
join public.calendar_source_datasets d using (source_id);

alter table public.calendar_countries enable row level security;
alter table public.calendar_sources enable row level security;
alter table public.calendar_source_datasets enable row level security;
alter table public.calendar_source_licenses enable row level security;
alter table public.calendar_source_license_audit enable row level security;
alter table public.calendar_indicators enable row level security;
alter table public.calendar_indicator_sources enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_event_source_identities enable row level security;
alter table public.calendar_event_source_records enable row level security;
alter table public.calendar_event_schedules enable row level security;
alter table public.calendar_observations enable row level security;
alter table public.calendar_observation_revisions enable row level security;
alter table public.calendar_ingestion_runs enable row level security;
alter table public.calendar_ingestion_errors enable row level security;
alter table public.calendar_data_quality_checks enable row level security;
alter table public.calendar_data_deletion_requests enable row level security;
alter table public.calendar_data_deletion_audit enable row level security;

revoke all on table public.calendar_countries from public, anon, authenticated, service_role;
revoke all on table public.calendar_sources from public, anon, authenticated, service_role;
revoke all on table public.calendar_source_datasets from public, anon, authenticated, service_role;
revoke all on table public.calendar_source_licenses from public, anon, authenticated, service_role;
revoke all on table public.calendar_source_license_audit from public, anon, authenticated, service_role;
revoke all on table public.calendar_indicators from public, anon, authenticated, service_role;
revoke all on table public.calendar_indicator_sources from public, anon, authenticated, service_role;
revoke all on table public.calendar_events from public, anon, authenticated, service_role;
revoke all on table public.calendar_event_source_identities from public, anon, authenticated, service_role;
revoke all on table public.calendar_event_source_records from public, anon, authenticated, service_role;
revoke all on table public.calendar_event_schedules from public, anon, authenticated, service_role;
revoke all on table public.calendar_observations from public, anon, authenticated, service_role;
revoke all on table public.calendar_observation_revisions from public, anon, authenticated, service_role;
revoke all on table public.calendar_ingestion_runs from public, anon, authenticated, service_role;
revoke all on table public.calendar_ingestion_errors from public, anon, authenticated, service_role;
revoke all on table public.calendar_data_quality_checks from public, anon, authenticated, service_role;
revoke all on table public.calendar_data_deletion_requests from public, anon, authenticated, service_role;
revoke all on table public.calendar_data_deletion_audit from public, anon, authenticated, service_role;

revoke all on public.api_calendar_sources from public, anon, authenticated, service_role;
revoke all on public.api_calendar_countries from public, anon, authenticated, service_role;
revoke all on public.api_calendar_indicators from public, anon, authenticated, service_role;
revoke all on public.api_calendar_events from public, anon, authenticated, service_role;
revoke all on public.api_calendar_observations from public, anon, authenticated, service_role;
revoke all on public.api_calendar_revisions from public, anon, authenticated, service_role;
revoke all on public.api_calendar_status from public, anon, authenticated, service_role;
grant usage on schema public to service_role;
grant select on public.api_calendar_sources to service_role;
grant select on public.api_calendar_countries to service_role;
grant select on public.api_calendar_indicators to service_role;
grant select on public.api_calendar_events to service_role;
grant select on public.api_calendar_observations to service_role;
grant select on public.api_calendar_revisions to service_role;
grant select on public.api_calendar_status to service_role;
revoke create on schema public from public, anon, authenticated, service_role;
revoke all on public.internal_calendar_dataset_permissions from public, anon, authenticated, service_role;
grant select on public.internal_calendar_dataset_permissions to service_role;
revoke all on public.calendar_dataset_health from public, anon, authenticated, service_role;

revoke all on function public.calendar_sha256(bytea) from public, anon, authenticated, service_role;
revoke all on function public.audit_calendar_source_license() from public, anon, authenticated, service_role;
revoke all on function public.prevent_calendar_license_delete() from public, anon, authenticated, service_role;
revoke all on function public.reject_calendar_history_update() from public, anon, authenticated, service_role;
revoke all on function public.validate_calendar_observation() from public, anon, authenticated, service_role;
revoke all on function public.validate_calendar_observation_revision() from public, anon, authenticated, service_role;
revoke all on function public.validate_calendar_data_quality_check() from public, anon, authenticated, service_role;
revoke all on function public.ingest_calendar_schedule(text, jsonb, integer, public.calendar_run_mode, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.record_calendar_ingestion_failure(text, text, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.purge_calendar_dataset(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ingest_calendar_schedule(text, jsonb, integer, public.calendar_run_mode, jsonb) to service_role;
grant execute on function public.record_calendar_ingestion_failure(text, text, text, integer, integer) to service_role;
