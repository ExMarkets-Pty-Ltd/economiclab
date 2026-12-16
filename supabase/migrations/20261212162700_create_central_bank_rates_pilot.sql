-- Apply only to the independently provisioned public EconomicLab project
-- after review. This migration is not for app.economiclab.co.za.

create table public.central_bank_rate_sources (
  source_id text primary key check (
    source_id in ('gb.bank-of-england', 'ca.bank-of-canada', 'ea.ecb')
  ),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  country_name text not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  central_bank text not null,
  source_name text not null,
  measure_code text not null,
  measure_name text not null,
  unit text not null,
  source_unit text not null,
  endpoint_url text not null check (endpoint_url like 'https://%'),
  official_source_url text not null check (official_source_url like 'https://%'),
  terms_url text not null check (terms_url like 'https://%'),
  license_name text not null,
  license_url text not null check (license_url like 'https://%'),
  attribution_text text not null,
  change_notice text not null,
  time_zone text not null,
  stale_after_seconds integer not null check (stale_after_seconds > 0),
  last_successful_verification_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

insert into public.central_bank_rate_sources (
  source_id, country_code, country_name, currency_code, central_bank,
  source_name, measure_code, measure_name, unit, source_unit,
  endpoint_url, official_source_url, terms_url, license_name, license_url,
  attribution_text, change_notice, time_zone, stale_after_seconds
)
values
(
  'gb.bank-of-england', 'GB', 'United Kingdom', 'GBP', 'Bank of England',
  'Official Bank Rate history', 'IUDBEDR', 'Official Bank Rate',
  'percent_per_annum', '%',
  'https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp',
  'https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp',
  'https://www.bankofengland.co.uk/legal',
  'Open Government Licence v3.0',
  'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
  'Source: Bank of England, Official Bank Rate history. Contains public sector information licensed under the Open Government Licence v3.0.',
  'Date and numeric formatting normalized; the published Bank Rate values are unchanged.',
  'Europe/London', 259200
),
(
  'ca.bank-of-canada', 'CA', 'Canada', 'CAD', 'Bank of Canada',
  'Bank of Canada Valet API series V39079', 'V39079',
  'Target for the overnight rate (business daily)',
  'percent_per_annum', 'Percent',
  'https://www.bankofcanada.ca/valet/observations/V39079/json',
  'https://www.bankofcanada.ca/valet/observations/V39079/json',
  'https://www.bankofcanada.ca/terms/',
  'Bank of Canada Terms of Use',
  'https://www.bankofcanada.ca/terms/',
  'Source: Bank of Canada, Valet series V39079. Date and numeric formatting normalized; rate values unchanged. The source information is available free of charge from the Bank of Canada.',
  'Observation dates and numeric formatting normalized; the published rate values are unchanged.',
  'America/Toronto', 259200
),
(
  'ea.ecb', 'EA', 'Euro area', 'EUR', 'European Central Bank',
  'ECB Data Portal SDMX series', 'FM.B.U2.EUR.4F.KR.DFR.LEV',
  'Deposit facility - date of changes (raw data) - Level',
  'percent_per_annum', 'PCPA',
  'https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV',
  'https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?format=csvdata',
  'https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html',
  'ECB website copyright terms',
  'https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html',
  'Source: European Central Bank (ECB). Date and numeric formatting normalized; the published rate values are unchanged. ECB data is available free of charge from the ECB Data Portal.',
  'SDMX records normalized to ISO dates and decimal values; rate values are unchanged.',
  'Europe/Brussels', 604800
);

create table public.central_bank_rate_ingestion_runs (
  run_id uuid primary key default pg_catalog.gen_random_uuid(),
  source_id text not null references public.central_bank_rate_sources(source_id),
  status text not null check (status in ('succeeded', 'failed')),
  attempt integer not null check (attempt > 0),
  started_at timestamptz not null,
  finished_at timestamptz not null default pg_catalog.now(),
  records_seen integer not null default 0 check (records_seen >= 0),
  records_inserted integer not null default 0 check (records_inserted >= 0),
  records_corrected integer not null default 0 check (records_corrected >= 0),
  records_unchanged integer not null default 0 check (records_unchanged >= 0),
  response_evidence jsonb not null default '{}'::jsonb,
  error_code text,
  error_message text,
  endpoint_url text check (endpoint_url is null or endpoint_url like 'https://%'),
  parser_version text,
  check (
    (status = 'succeeded' and error_code is null and records_seen > 0)
    or (status = 'failed' and error_code is not null)
  )
);

create index central_bank_rate_runs_source_finished
  on public.central_bank_rate_ingestion_runs(source_id, finished_at desc);

create table public.central_bank_rate_observations (
  observation_id uuid primary key default pg_catalog.gen_random_uuid(),
  source_id text not null references public.central_bank_rate_sources(source_id),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  country_name text not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  central_bank text not null,
  source_name text not null,
  measure_code text not null,
  measure_name text not null,
  unit text not null,
  source_unit text not null,
  rate_value numeric(18, 8) not null check (
    rate_value::text not in ('NaN', 'Infinity', '-Infinity')
  ),
  effective_date date not null,
  published_date date,
  observation_status text check (observation_status is null or observation_status = 'A'),
  last_verified_at timestamptz not null,
  official_source_url text not null check (official_source_url like 'https://%'),
  source_record_id text not null check (
    pg_catalog.length(pg_catalog.btrim(source_record_id)) between 1 and 200
  ),
  attribution_text text not null,
  change_notice text not null,
  license_name text not null,
  license_url text not null check (license_url like 'https://%'),
  terms_url text not null check (terms_url like 'https://%'),
  parser_version text not null check (
    pg_catalog.length(pg_catalog.btrim(parser_version)) > 0
  ),
  revision_number integer not null check (revision_number > 0),
  supersedes_observation_id uuid references public.central_bank_rate_observations(observation_id),
  ingested_at timestamptz not null default pg_catalog.now(),
  unique (source_id, effective_date, revision_number),
  check (
    (revision_number = 1 and supersedes_observation_id is null)
    or (revision_number > 1 and supersedes_observation_id is not null)
  )
);

create index central_bank_rate_observations_current
  on public.central_bank_rate_observations(
    source_id, effective_date desc, revision_number desc
  );

create view public.api_central_bank_rates as
select distinct on (source.source_id)
  observation.source_id,
  observation.country_code,
  observation.country_name,
  observation.currency_code,
  observation.central_bank,
  observation.source_name,
  observation.measure_code,
  observation.measure_name,
  observation.unit,
  observation.source_unit,
  observation.rate_value,
  observation.effective_date,
  observation.published_date,
  observation.observation_status,
  observation.last_verified_at,
  source.last_successful_verification_at,
  observation.official_source_url,
  observation.source_record_id,
  observation.attribution_text,
  observation.change_notice,
  observation.license_name,
  observation.license_url,
  observation.terms_url,
  observation.parser_version,
  observation.revision_number,
  case
    when source.last_successful_verification_at is null
      or source.last_successful_verification_at <
        pg_catalog.now() - pg_catalog.make_interval(secs => source.stale_after_seconds)
      then 'stale'
    else 'current'
  end as data_status
from public.central_bank_rate_sources as source
join public.central_bank_rate_observations as observation
  on observation.source_id = source.source_id
where observation.effective_date <=
  (pg_catalog.now() at time zone source.time_zone)::date
order by
  source.source_id,
  observation.effective_date desc,
  observation.revision_number desc;

create function public.ingest_central_bank_rate_observations(
  p_source_id text,
  p_records jsonb,
  p_attempt integer,
  p_evidence jsonb,
  p_started_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.central_bank_rate_sources%rowtype;
  v_record jsonb;
  v_effective_date date;
  v_published_date date;
  v_observation_status text;
  v_rate_value numeric(18, 8);
  v_previous public.central_bank_rate_observations%rowtype;
  v_revision integer;
  v_run_id uuid;
  v_verified_at timestamptz;
  v_inserted integer := 0;
  v_corrected integer := 0;
  v_unchanged integer := 0;
  v_record_count integer;
  v_source_url text;
  v_source_record_id text;
  v_parser_version text;
begin
  if p_attempt is null or p_attempt < 1 then
    raise exception 'Ingestion attempt must be positive';
  end if;
  if pg_catalog.jsonb_typeof(p_records) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_records) = 0 then
    raise exception 'Rate ingestion requires a non-empty records array';
  end if;
  if p_started_at is null or p_started_at > pg_catalog.now() + interval '1 minute' then
    raise exception 'Rate ingestion start timestamp is invalid';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_records) as r(value)
    group by r.value->>'effectiveDate'
    having pg_catalog.count(*) > 1
  ) then
    raise exception 'Rate ingestion batch contains duplicate effective dates';
  end if;
  if pg_catalog.jsonb_typeof(p_evidence) is distinct from 'object'
    or pg_catalog.jsonb_typeof(p_evidence->'requests') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_evidence->'requests') = 0 then
    raise exception 'Rate ingestion response evidence is invalid';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_evidence->'requests') as req(value)
    where coalesce(req.value->>'endpointUrl', '') not like 'https://%'
      or coalesce(req.value->>'httpStatus', '') !~ '^2[0-9][0-9]$'
      or coalesce(req.value->>'bodySha256', '') !~ '^[a-f0-9]{64}$'
      or coalesce(req.value->>'recordCount', '') !~ '^[1-9][0-9]*$'
  ) then
    raise exception 'Rate ingestion response evidence contains an invalid request record';
  end if;
  if coalesce(p_evidence->>'verifiedAt', '') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
    or coalesce(p_evidence->>'parserVersion', '') = '' then
    raise exception 'Rate ingestion evidence is missing verification or parser metadata';
  end if;

  v_verified_at := (p_evidence->>'verifiedAt')::timestamptz;
  if v_verified_at > pg_catalog.now() + interval '1 minute' then
    raise exception 'Rate verification timestamp cannot be future-dated';
  end if;
  v_parser_version := p_evidence->>'parserVersion';
  v_record_count := pg_catalog.jsonb_array_length(p_records);

  select * into v_source
  from public.central_bank_rate_sources
  where source_id = p_source_id
  for update;
  if not found then
    raise exception 'Unsupported central-bank rate source';
  end if;

  insert into public.central_bank_rate_ingestion_runs (
    source_id, status, attempt, started_at, records_seen, response_evidence, parser_version
  )
  values (
    p_source_id, 'succeeded', p_attempt, p_started_at, v_record_count,
    p_evidence, v_parser_version
  )
  returning run_id into v_run_id;

  for v_record in select value from pg_catalog.jsonb_array_elements(p_records)
  loop
    if v_record->>'sourceId' is distinct from v_source.source_id
      or v_record->>'countryCode' is distinct from v_source.country_code
      or v_record->>'countryName' is distinct from v_source.country_name
      or v_record->>'currencyCode' is distinct from v_source.currency_code
      or v_record->>'centralBank' is distinct from v_source.central_bank
      or v_record->>'sourceName' is distinct from v_source.source_name
      or v_record->>'measureCode' is distinct from v_source.measure_code
      or v_record->>'measureName' is distinct from v_source.measure_name
      or v_record->>'unit' is distinct from v_source.unit
      or v_record->>'sourceUnit' is distinct from v_source.source_unit
      or v_record->>'licenseName' is distinct from v_source.license_name
      or v_record->>'licenseUrl' is distinct from v_source.license_url
      or v_record->>'termsUrl' is distinct from v_source.terms_url
      or v_record->>'attributionText' is distinct from v_source.attribution_text
      or v_record->>'changeNotice' is distinct from v_source.change_notice
      or v_record->>'parserVersion' is distinct from v_parser_version
      or v_record->>'lastVerifiedAt' is distinct from p_evidence->>'verifiedAt' then
      raise exception 'Rate record metadata does not match the approved source definition';
    end if;

    if coalesce(v_record->>'effectiveDate', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(v_record->>'rateValue', '') !~ '^-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,8})?$'
      or coalesce(v_record->>'sourceRecordId', '') = '' then
      raise exception 'Rate record has an invalid value, date, or identifier';
    end if;
    v_observation_status := nullif(v_record->>'observationStatus', '');
    if (p_source_id = 'ea.ecb' and v_observation_status is distinct from 'A')
      or (p_source_id <> 'ea.ecb' and v_observation_status is not null) then
      raise exception 'Rate record has a missing or unaccepted observation status';
    end if;

    v_effective_date := (v_record->>'effectiveDate')::date;
    v_rate_value := (v_record->>'rateValue')::numeric(18, 8);
    v_source_url := v_record->>'officialSourceUrl';
    v_source_record_id := v_record->>'sourceRecordId';

    if v_source_url is null
      or v_source_url not like (v_source.endpoint_url || '%') then
      raise exception 'Rate record URL is outside the configured official endpoint';
    end if;
    if v_record->>'publishedDate' is not null
      and v_record->>'publishedDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Rate publication date is invalid';
    end if;
    v_published_date := nullif(v_record->>'publishedDate', '')::date;
    if v_published_date > (v_verified_at at time zone 'UTC')::date then
      raise exception 'Rate publication date cannot be later than verification date';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_source_id),
      pg_catalog.hashtext(v_effective_date::text)
    );

    select * into v_previous
    from public.central_bank_rate_observations
    where source_id = p_source_id and effective_date = v_effective_date
    order by revision_number desc
    limit 1
    for update;

    if v_previous.observation_id is null then
      v_revision := 1;
      v_inserted := v_inserted + 1;
    elsif v_previous.rate_value = v_rate_value
      and v_previous.country_code is not distinct from v_source.country_code
      and v_previous.country_name is not distinct from v_source.country_name
      and v_previous.currency_code is not distinct from v_source.currency_code
      and v_previous.central_bank is not distinct from v_source.central_bank
      and v_previous.source_name is not distinct from v_source.source_name
      and v_previous.measure_code is not distinct from v_source.measure_code
      and v_previous.measure_name is not distinct from v_source.measure_name
      and v_previous.unit is not distinct from v_source.unit
      and v_previous.source_unit is not distinct from v_source.source_unit
      and v_previous.published_date is not distinct from v_published_date
      and v_previous.observation_status is not distinct from v_observation_status
      and v_previous.official_source_url is not distinct from v_source_url
      and v_previous.source_record_id is not distinct from v_source_record_id
      and v_previous.attribution_text is not distinct from v_source.attribution_text
      and v_previous.change_notice is not distinct from v_source.change_notice
      and v_previous.license_name is not distinct from v_source.license_name
      and v_previous.license_url is not distinct from v_source.license_url
      and v_previous.terms_url is not distinct from v_source.terms_url
      and v_previous.parser_version is not distinct from v_parser_version then
      update public.central_bank_rate_observations
      set last_verified_at = greatest(last_verified_at, v_verified_at)
      where observation_id = v_previous.observation_id;
      v_unchanged := v_unchanged + 1;
      continue;
    else
      v_revision := v_previous.revision_number + 1;
      v_corrected := v_corrected + 1;
    end if;

    insert into public.central_bank_rate_observations (
      source_id, country_code, country_name, currency_code, central_bank,
      source_name, measure_code, measure_name, unit, source_unit, rate_value,
      effective_date, published_date, observation_status, last_verified_at,
      official_source_url, source_record_id, attribution_text, change_notice, license_name,
      license_url, terms_url, parser_version, revision_number,
      supersedes_observation_id
    )
    values (
      v_source.source_id, v_source.country_code, v_source.country_name,
      v_source.currency_code, v_source.central_bank, v_source.source_name,
      v_source.measure_code, v_source.measure_name, v_source.unit,
      v_source.source_unit, v_rate_value, v_effective_date,
      v_published_date, v_observation_status, v_verified_at,
      v_source_url, v_source_record_id, v_source.attribution_text,
      v_source.change_notice, v_source.license_name, v_source.license_url,
      v_source.terms_url, v_parser_version, v_revision,
      v_previous.observation_id
    );
  end loop;

  update public.central_bank_rate_sources
  set last_successful_verification_at = greatest(
        coalesce(last_successful_verification_at, v_verified_at),
        v_verified_at
      ),
      updated_at = pg_catalog.now()
  where source_id = p_source_id;

  update public.central_bank_rate_ingestion_runs
  set records_inserted = v_inserted,
      records_corrected = v_corrected,
      records_unchanged = v_unchanged,
      finished_at = pg_catalog.now()
  where run_id = v_run_id;

  return pg_catalog.jsonb_build_object(
    'runId', v_run_id,
    'recordsSeen', v_record_count,
    'recordsInserted', v_inserted,
    'recordsCorrected', v_corrected,
    'recordsUnchanged', v_unchanged,
    'lastVerifiedAt', v_verified_at
  );
end;
$$;

create function public.record_central_bank_rate_ingestion_failure(
  p_source_id text,
  p_error_code text,
  p_message text,
  p_attempt integer,
  p_endpoint_url text,
  p_parser_version text,
  p_started_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run_id uuid;
begin
  if p_attempt is null or p_attempt < 1
    or coalesce(p_error_code, '') = ''
    or coalesce(p_message, '') = '' then
    raise exception 'Rate ingestion failure record is invalid';
  end if;

  insert into public.central_bank_rate_ingestion_runs (
    source_id, status, attempt, started_at, error_code, error_message,
    endpoint_url, parser_version
  )
  values (
    p_source_id, 'failed', p_attempt, p_started_at,
    pg_catalog.left(p_error_code, 100),
    pg_catalog.left(p_message, 2000), p_endpoint_url, nullif(p_parser_version, '')
  )
  returning run_id into v_run_id;
  return v_run_id;
end;
$$;

alter table public.central_bank_rate_sources enable row level security;
alter table public.central_bank_rate_ingestion_runs enable row level security;
alter table public.central_bank_rate_observations enable row level security;

revoke all on table public.central_bank_rate_sources
  from public, anon, authenticated, service_role;
revoke all on table public.central_bank_rate_ingestion_runs
  from public, anon, authenticated, service_role;
revoke all on table public.central_bank_rate_observations
  from public, anon, authenticated, service_role;
revoke all on public.api_central_bank_rates
  from public, anon, authenticated, service_role;

grant usage on schema public to service_role;
grant select on public.api_central_bank_rates to service_role;
revoke all on function public.ingest_central_bank_rate_observations(
  text, jsonb, integer, jsonb, timestamptz
) from public, anon, authenticated, service_role;
revoke all on function public.record_central_bank_rate_ingestion_failure(
  text, text, text, integer, text, text, timestamptz
) from public, anon, authenticated, service_role;
grant execute on function public.ingest_central_bank_rate_observations(
  text, jsonb, integer, jsonb, timestamptz
) to service_role;
grant execute on function public.record_central_bank_rate_ingestion_failure(
  text, text, text, integer, text, text, timestamptz
) to service_role;
