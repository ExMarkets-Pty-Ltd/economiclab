-- Run only against an isolated, disposable local Supabase/PostgreSQL database
-- after applying the central-bank rates pilot migration.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_source public.central_bank_rate_sources%rowtype;
  v_record jsonb;
  v_evidence jsonb;
  v_result jsonb;
  v_effective_date date := (pg_catalog.now() at time zone 'Europe/Brussels')::date;
  v_verified_at timestamptz;
  v_count integer;
  v_iteration integer;
  v_rejected boolean;
  v_view_record record;
  v_first_id uuid;
  v_changed_id uuid;
  v_metadata_id uuid;
  v_first_revision integer;
  v_changed_revision integer;
  v_metadata_revision integer;
  v_changed_supersedes uuid;
  v_metadata_supersedes uuid;
  v_role text;
  v_table text;
  v_ingest_function regprocedure :=
    'public.ingest_central_bank_rate_observations(text,jsonb,integer,jsonb,timestamptz)'::regprocedure;
  v_failure_function regprocedure :=
    'public.record_central_bank_rate_ingestion_failure(text,text,text,integer,text,text,timestamptz)'::regprocedure;
begin
  if has_table_privilege('anon', 'public.api_central_bank_rates', 'SELECT')
    or has_table_privilege('authenticated', 'public.api_central_bank_rates', 'SELECT')
    or has_table_privilege('anon', 'public.central_bank_rate_sources', 'SELECT')
    or has_table_privilege('authenticated', 'public.central_bank_rate_sources', 'SELECT')
    or has_table_privilege('anon', 'public.central_bank_rate_ingestion_runs', 'SELECT')
    or has_table_privilege('authenticated', 'public.central_bank_rate_ingestion_runs', 'SELECT')
    or has_table_privilege('anon', 'public.central_bank_rate_observations', 'SELECT')
    or has_table_privilege('authenticated', 'public.central_bank_rate_observations', 'SELECT') then
    raise exception 'A browser role can read central-bank rates database objects';
  end if;
  if not has_table_privilege('service_role', 'public.api_central_bank_rates', 'SELECT')
    or has_table_privilege('service_role', 'public.api_central_bank_rates', 'INSERT')
    or has_table_privilege('service_role', 'public.api_central_bank_rates', 'UPDATE')
    or has_table_privilege('service_role', 'public.api_central_bank_rates', 'DELETE') then
    raise exception 'Central-bank rates view permissions are incorrect';
  end if;
  if has_table_privilege('service_role', 'public.central_bank_rate_sources', 'SELECT')
    or has_table_privilege('service_role', 'public.central_bank_rate_ingestion_runs', 'SELECT')
    or has_table_privilege('service_role', 'public.central_bank_rate_observations', 'SELECT') then
    raise exception 'The service role has direct protected-table read privileges';
  end if;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach v_table in array array[
      'public.central_bank_rate_sources',
      'public.central_bank_rate_ingestion_runs',
      'public.central_bank_rate_observations'
    ] loop
      if has_table_privilege(v_role, v_table, 'INSERT')
        or has_table_privilege(v_role, v_table, 'UPDATE')
        or has_table_privilege(v_role, v_table, 'DELETE') then
        raise exception 'Role % has direct write privileges on %', v_role, v_table;
      end if;
    end loop;
  end loop;
  if has_function_privilege('anon', v_ingest_function, 'EXECUTE')
    or has_function_privilege('authenticated', v_ingest_function, 'EXECUTE')
    or not has_function_privilege('service_role', v_ingest_function, 'EXECUTE')
    or has_function_privilege('anon', v_failure_function, 'EXECUTE')
    or has_function_privilege('authenticated', v_failure_function, 'EXECUTE')
    or not has_function_privilege('service_role', v_failure_function, 'EXECUTE') then
    raise exception 'Central-bank rate RPC permissions are incorrect';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.central_bank_rate_sources'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.central_bank_rate_ingestion_runs'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.central_bank_rate_observations'::regclass and relrowsecurity
  ) then
    raise exception 'Row-level security is not enabled for every central-bank rates table';
  end if;

  select * into v_source
  from public.central_bank_rate_sources
  where source_id = 'ea.ecb';
  if not found then
    raise exception 'The ECB central-bank rate source fixture is missing';
  end if;

  v_record := pg_catalog.jsonb_build_object(
    'sourceId', v_source.source_id,
    'countryCode', v_source.country_code,
    'countryName', v_source.country_name,
    'currencyCode', v_source.currency_code,
    'centralBank', v_source.central_bank,
    'sourceName', v_source.source_name,
    'measureCode', v_source.measure_code,
    'measureName', v_source.measure_name,
    'unit', v_source.unit,
    'sourceUnit', v_source.source_unit,
    'rateValue', '2.5',
    'effectiveDate', v_effective_date::text,
    'publishedDate', null,
    'observationStatus', 'A',
    'lastVerifiedAt', null,
    'officialSourceUrl', v_source.official_source_url,
    'sourceRecordId', 'test-central-bank:original',
    'attributionText', v_source.attribution_text,
    'changeNotice', v_source.change_notice,
    'licenseName', v_source.license_name,
    'licenseUrl', v_source.license_url,
    'termsUrl', v_source.terms_url,
    'parserVersion', 'ecb-dfr-sdmx-v2'
  );

  for v_iteration in 1..5 loop
    if v_iteration = 3 then
      v_record := pg_catalog.jsonb_set(v_record, '{rateValue}', '"2.6"'::jsonb);
    elsif v_iteration >= 4 then
      v_record := pg_catalog.jsonb_set(
        v_record, '{sourceRecordId}', '"test-central-bank:corrected"'::jsonb
      );
    end if;
    v_verified_at := pg_catalog.clock_timestamp();
    v_record := pg_catalog.jsonb_set(
      v_record, '{lastVerifiedAt}', pg_catalog.to_jsonb(v_verified_at::text)
    );
    v_evidence := pg_catalog.jsonb_build_object(
      'verifiedAt', v_verified_at,
      'parserVersion', 'ecb-dfr-sdmx-v2',
      'requests', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'endpointUrl', v_source.official_source_url,
        'httpStatus', 200,
        'bodySha256', pg_catalog.repeat('a', 64),
        'recordCount', 1
      ))
    );
    v_record := pg_catalog.jsonb_set(
      v_record,
      '{lastVerifiedAt}',
      pg_catalog.to_jsonb(v_evidence->>'verifiedAt')
    );
    v_result := public.ingest_central_bank_rate_observations(
      'ea.ecb',
      pg_catalog.jsonb_build_array(v_record),
      v_iteration,
      v_evidence,
      pg_catalog.clock_timestamp()
    );
    if v_iteration in (2, 5)
      and v_result->>'recordsUnchanged' is distinct from '1' then
      raise exception 'An identical observation created an unnecessary revision';
    end if;
    if v_iteration in (3, 4)
      and v_result->>'recordsCorrected' is distinct from '1' then
      raise exception 'A rate or source-metadata correction was not revised';
    end if;
  end loop;

  v_rejected := false;
  begin
    perform public.ingest_central_bank_rate_observations(
      'ea.ecb',
      pg_catalog.jsonb_build_array(v_record, v_record),
      6,
      v_evidence,
      pg_catalog.clock_timestamp()
    );
  exception when others then
    v_rejected := sqlerrm =
      'Rate ingestion batch contains duplicate effective dates';
  end;
  if not v_rejected then
    raise exception 'Duplicate effective dates in one ingestion batch were not rejected';
  end if;

  select pg_catalog.count(*) into v_count
  from public.central_bank_rate_observations
  where source_id = 'ea.ecb'
    and effective_date = v_effective_date
    and source_record_id like 'test-central-bank:%';
  if v_count <> 3 then
    raise exception 'Identical observations were not idempotent or corrections were lost';
  end if;
  if not exists (
    select 1 from public.central_bank_rate_observations
    where source_id = 'ea.ecb'
      and effective_date = v_effective_date
      and source_record_id = 'test-central-bank:original'
      and rate_value = 2.5
  ) then
    raise exception 'The original rate observation was not preserved';
  end if;
  select observation_id, revision_number
    into v_first_id, v_first_revision
  from public.central_bank_rate_observations
  where source_id = 'ea.ecb'
    and effective_date = v_effective_date
    and source_record_id = 'test-central-bank:original'
    and rate_value = 2.5;
  select observation_id, revision_number, supersedes_observation_id
    into v_changed_id, v_changed_revision, v_changed_supersedes
  from public.central_bank_rate_observations
  where source_id = 'ea.ecb'
    and effective_date = v_effective_date
    and source_record_id = 'test-central-bank:original'
    and rate_value = 2.6;
  select observation_id, revision_number, supersedes_observation_id
    into v_metadata_id, v_metadata_revision, v_metadata_supersedes
  from public.central_bank_rate_observations
  where source_id = 'ea.ecb'
    and effective_date = v_effective_date
    and source_record_id = 'test-central-bank:corrected'
    and rate_value = 2.6;
  if v_first_id is null or v_first_revision <> 1
    or v_changed_id is null or v_changed_revision <> v_first_revision + 1
    or v_changed_supersedes is distinct from v_first_id
    or v_metadata_id is null or v_metadata_revision <> v_changed_revision + 1
    or v_metadata_supersedes is distinct from v_changed_id then
    raise exception 'Observation revision numbers or supersedes links are incorrect';
  end if;
  select * into v_view_record
  from public.api_central_bank_rates
  where source_id = 'ea.ecb';
  if not found then
    raise exception 'The current-rate view returned no ECB record';
  end if;
  if v_view_record.effective_date <> v_effective_date
    or v_view_record.rate_value <> 2.6
    or v_view_record.source_record_id <> 'test-central-bank:corrected'
    or v_view_record.observation_status <> 'A' then
    raise exception 'The current-rate view did not select the corrected applicable revision';
  end if;

  for v_iteration in 1..2 loop
    if v_iteration = 1 then
      v_record := pg_catalog.jsonb_set(
        v_record, '{observationStatus}', '"P"'::jsonb
      );
    else
      v_record := v_record - 'observationStatus';
    end if;
    v_verified_at := pg_catalog.clock_timestamp();
    v_record := pg_catalog.jsonb_set(
      v_record, '{lastVerifiedAt}', pg_catalog.to_jsonb(v_verified_at::text)
    );
    v_evidence := pg_catalog.jsonb_set(
      v_evidence, '{verifiedAt}', pg_catalog.to_jsonb(v_verified_at)
    );
    v_record := pg_catalog.jsonb_set(
      v_record,
      '{lastVerifiedAt}',
      pg_catalog.to_jsonb(v_evidence->>'verifiedAt')
    );
    v_rejected := false;
    begin
      perform public.ingest_central_bank_rate_observations(
        'ea.ecb',
        pg_catalog.jsonb_build_array(v_record),
        1,
        v_evidence,
        pg_catalog.clock_timestamp()
      );
    exception when others then
      v_rejected := sqlerrm =
        'Rate record has a missing or unaccepted observation status';
    end;
    if not v_rejected then
      raise exception 'Missing or nonaccepted ECB observation status was ingested';
    end if;
  end loop;
end;
$$;

set local role anon;
do $$
declare
  v_denied boolean := false;
  v_table text;
  v_statement text;
begin
  foreach v_table in array array[
    'public.api_central_bank_rates',
    'public.central_bank_rate_sources',
    'public.central_bank_rate_ingestion_runs',
    'public.central_bank_rate_observations'
  ] loop
    v_denied := false;
    begin
      execute format('select 1 from %s limit 1', v_table);
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'The anon browser role directly selected from %', v_table;
    end if;
  end loop;

  foreach v_table in array array[
    'public.central_bank_rate_sources',
    'public.central_bank_rate_ingestion_runs',
    'public.central_bank_rate_observations'
  ] loop
    foreach v_statement in array array[
      'insert into %s default values',
      'update %s set source_id = source_id',
      'delete from %s'
    ] loop
      v_denied := false;
      begin
        execute format(v_statement, v_table);
      exception when insufficient_privilege then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'The anon browser role directly wrote to %', v_table;
      end if;
    end loop;
  end loop;

  foreach v_statement in array array[
    'select public.ingest_central_bank_rate_observations('
      '''ea.ecb'', ''[]''::jsonb, 1, ''{}''::jsonb, clock_timestamp())',
    'select public.record_central_bank_rate_ingestion_failure('
      '''ea.ecb'', ''test'', ''test'', 1, null, null, clock_timestamp())'
  ] loop
    v_denied := false;
    begin
      execute v_statement;
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'The anon browser role executed a privileged ingestion RPC';
    end if;
  end loop;
end;
$$;
reset role;

set local role authenticated;
do $$
declare
  v_denied boolean := false;
  v_table text;
  v_statement text;
begin
  foreach v_table in array array[
    'public.api_central_bank_rates',
    'public.central_bank_rate_sources',
    'public.central_bank_rate_ingestion_runs',
    'public.central_bank_rate_observations'
  ] loop
    v_denied := false;
    begin
      execute format('select 1 from %s limit 1', v_table);
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'The authenticated browser role directly selected from %', v_table;
    end if;
  end loop;

  foreach v_table in array array[
    'public.central_bank_rate_sources',
    'public.central_bank_rate_ingestion_runs',
    'public.central_bank_rate_observations'
  ] loop
    foreach v_statement in array array[
      'insert into %s default values',
      'update %s set source_id = source_id',
      'delete from %s'
    ] loop
      v_denied := false;
      begin
        execute format(v_statement, v_table);
      exception when insufficient_privilege then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'The authenticated browser role directly wrote to %', v_table;
      end if;
    end loop;
  end loop;

  foreach v_statement in array array[
    'select public.ingest_central_bank_rate_observations('
      '''ea.ecb'', ''[]''::jsonb, 1, ''{}''::jsonb, clock_timestamp())',
    'select public.record_central_bank_rate_ingestion_failure('
      '''ea.ecb'', ''test'', ''test'', 1, null, null, clock_timestamp())'
  ] loop
    v_denied := false;
    begin
      execute v_statement;
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'The authenticated browser role executed a privileged ingestion RPC';
    end if;
  end loop;
end;
$$;
reset role;

create temporary table central_bank_rates_test_rpc_payload
on commit drop
as
with test_clock as (
  select
    source.source_id,
    source.time_zone,
    pg_catalog.clock_timestamp() as verified_at,
    (pg_catalog.now() at time zone source.time_zone)::date as current_effective_date
  from public.central_bank_rate_sources as source
  where source.source_id = 'ea.ecb'
)
select
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sourceId', source.source_id,
    'countryCode', source.country_code,
    'countryName', source.country_name,
    'currencyCode', source.currency_code,
    'centralBank', source.central_bank,
    'sourceName', source.source_name,
    'measureCode', source.measure_code,
    'measureName', source.measure_name,
    'unit', source.unit,
    'sourceUnit', source.source_unit,
    'rateValue', '2.7',
    'effectiveDate', (test_clock.current_effective_date + 1)::text,
    'publishedDate', null,
    'observationStatus', 'A',
    'lastVerifiedAt', test_clock.verified_at,
    'officialSourceUrl', source.official_source_url,
    'sourceRecordId', 'test-central-bank:service-role-future',
    'attributionText', source.attribution_text,
    'changeNotice', source.change_notice,
    'licenseName', source.license_name,
    'licenseUrl', source.license_url,
    'termsUrl', source.terms_url,
    'parserVersion', 'ecb-dfr-sdmx-v2'
  )) as records,
  pg_catalog.jsonb_build_object(
    'verifiedAt', test_clock.verified_at,
    'parserVersion', 'ecb-dfr-sdmx-v2',
    'requests', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'endpointUrl', source.official_source_url,
      'httpStatus', 200,
      'bodySha256', pg_catalog.repeat('b', 64),
      'recordCount', 1
    ))
  ) as evidence,
  test_clock.current_effective_date,
  test_clock.current_effective_date + 1 as future_effective_date
from public.central_bank_rate_sources as source
join test_clock on test_clock.source_id = source.source_id;

grant select on central_bank_rates_test_rpc_payload to service_role;

set local role service_role;
do $$
declare
  v_denied boolean := false;
  v_table text;
  v_statement text;
  v_records jsonb;
  v_evidence jsonb;
  v_result jsonb;
  v_failure_run_id uuid;
begin
  begin
    perform 1 from public.api_central_bank_rates limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if v_denied then
    raise exception 'The service role cannot read the central-bank rates view';
  end;

  foreach v_table in array array[
    'public.central_bank_rate_sources',
    'public.central_bank_rate_ingestion_runs',
    'public.central_bank_rate_observations'
  ] loop
    v_denied := false;
    begin
      execute format('select 1 from %s limit 1', v_table);
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'The service role directly selected from %', v_table;
    end;
  end loop;

  foreach v_statement in array array[
    'insert into %s default values',
    'update %s set source_id = source_id',
    'delete from %s'
  ] loop
    foreach v_table in array array[
      'public.central_bank_rate_sources',
      'public.central_bank_rate_ingestion_runs',
      'public.central_bank_rate_observations'
    ] loop
      v_denied := false;
      begin
        execute format(v_statement, v_table);
      exception when insufficient_privilege then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'The service role directly wrote to %', v_table;
      end if;
    end loop;
  end loop;

  select records, evidence
    into v_records, v_evidence
  from pg_temp.central_bank_rates_test_rpc_payload;
  v_result := public.ingest_central_bank_rate_observations(
    'ea.ecb',
    v_records,
    1,
    v_evidence,
    pg_catalog.clock_timestamp()
  );
  if v_result->>'recordsSeen' is distinct from '1'
    or v_result->>'recordsInserted' is distinct from '1' then
    raise exception 'The service role could not ingest through the approved RPC';
  end if;

  v_failure_run_id := public.record_central_bank_rate_ingestion_failure(
    'ea.ecb',
    'isolated_test_failure',
    'Synthetic isolated test failure',
    1,
    'https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV',
    'ecb-dfr-sdmx-v2',
    clock_timestamp()
  );
  if v_failure_run_id is null then
    raise exception 'The service role could not record a failure through the approved RPC';
  end if;
end;
$$;
reset role;

if not exists (
  select 1
  from public.central_bank_rate_ingestion_runs
  where source_id = 'ea.ecb'
    and status = 'failed'
    and error_code = 'isolated_test_failure'
    and error_message = 'Synthetic isolated test failure'
    and attempt = 1
) then
  raise exception 'The service role failure RPC did not persist the expected run';
end if;

do $$
declare
  v_expected_current_date date;
  v_future_date date;
  v_view_record record;
begin
  select current_effective_date, future_effective_date
    into v_expected_current_date, v_future_date
  from pg_temp.central_bank_rates_test_rpc_payload;
  select * into v_view_record
  from public.api_central_bank_rates
  where source_id = 'ea.ecb';
  if not found
    or v_view_record.effective_date <> v_expected_current_date
    or v_view_record.source_record_id <> 'test-central-bank:corrected' then
    raise exception 'The current-rate view selected an incorrect applicable observation';
  end if;
  if exists (
    select 1
    from public.api_central_bank_rates
    where source_id = 'ea.ecb'
      and effective_date = v_future_date
  ) then
    raise exception 'The current-rate view included a future-effective observation';
  end if;
end;
$$;

rollback;
