-- Integration assertions for an isolated, disposable database only.
-- These fixtures do not establish live connector status or real reuse permission.
begin;

create function public.test_fail_calendar_purge_completion()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'completed' and new.reason = 'Test dataset cleanup' then
    raise exception 'Forced purge failure for rollback test';
  end if;
  return new;
end;
$$;

create trigger test_calendar_purge_completion_failure
before update on public.calendar_data_deletion_requests
for each row execute function public.test_fail_calendar_purge_completion();

revoke all on function public.test_fail_calendar_purge_completion()
from public, anon, authenticated, service_role;

do $$
begin
  if has_schema_privilege('anon', 'public', 'CREATE')
     or has_schema_privilege('authenticated', 'public', 'CREATE')
     or has_schema_privilege('service_role', 'public', 'CREATE') then
    raise exception 'An API role can create objects in the public schema';
  end if;
  if not has_schema_privilege(session_user, 'public', 'CREATE')
     or not has_schema_privilege('service_role', 'public', 'USAGE') then
    raise exception 'Schema privilege revokes blocked the migration owner or Worker usage';
  end if;
end;
$$;

do $$
declare
  v_record jsonb;
  v_evidence jsonb;
  v_indicator_id uuid;
  v_other_indicator_id uuid;
  v_event_id uuid;
  v_other_event_id uuid;
  v_owned_event_without_identity_id uuid;
  v_run_id uuid;
  v_other_run_id uuid;
  v_other_source_run_id uuid;
  v_observation_run_id uuid;
  v_other_event_run_id uuid;
  v_consensus_run_id uuid;
  v_fixture_run_id uuid;
  v_unverified_run_id uuid;
  v_ingest_result jsonb;
  v_other_record jsonb;
  v_consensus_record jsonb;
  v_consensus_evidence jsonb;
  v_old_observation_id uuid;
  v_new_observation_id uuid;
  v_wrong_type_observation_id uuid;
  v_other_indicator_observation_id uuid;
  v_cross_event_observation_id uuid;
  v_consensus_observation_id uuid;
  v_deletion_request_id uuid;
  v_unretained_deletion_request_id uuid;
  v_related_deletion_request_id uuid;
  v_purge_result jsonb;
  v_actual numeric;
  v_consensus numeric;
  v_previous numeric;
  v_revised numeric;
  v_count integer;
begin
  v_record := jsonb_build_object(
    'sourceId', 'us.bea',
    'datasetId', 'us.bea.release_schedule',
    'sourceEventId', 'bea:gross-domestic-product:2026:1',
    'countryCode', 'US',
    'currency', 'USD',
    'name', 'Gross Domestic Product',
    'description', null,
    'category', 'growth',
    'impact', 'unknown',
    'scheduledDate', '2026-04-29',
    'scheduledAtUtc', '2026-04-29T16:30:00Z',
    'sourceScheduledDate', '2026-04-29',
    'sourceLocalTime', '12:30:00',
    'sourceTimezone', null,
    'sourceUtcOffset', '-04:00',
    'timePrecision', 'second',
    'eventStatus', 'scheduled',
    'referencePeriod', '2026-Q1',
    'sourcePublishedAt', '2026-04-29T16:30:00Z',
    'officialSourceUrl', 'https://www.bea.gov/news/schedule',
    'sourceRawRecord', jsonb_build_object(
      'name', 'Gross Domestic Product',
      'releaseDate', '2026-04-29T12:30:00-04:00'
    ),
    'retrievedAt', '2026-04-01T00:00:00Z'
  );
  v_evidence := jsonb_build_object(
    'origin', 'live',
    'endpointUrl', 'https://apps.bea.gov/API/signup/release_dates.json',
    'httpStatus', 200,
    'receivedAt', now(),
    'bodySha256', encode(
      public.calendar_sha256(convert_to('{"fixture":"isolated-test-only"}', 'UTF8')),
      'hex'
    ),
    'responseBodyBase64', encode(
      convert_to('{"fixture":"isolated-test-only"}', 'UTF8'),
      'base64'
    ),
    'recordCount', 1,
    'adapterVersion', 'bea-release-schedule-v1'
  );

  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', jsonb_build_array(v_record), 1,
      'scheduled_live', v_evidence
    );
    raise exception 'Unresolved dataset permission was not rejected';
  exception
    when others then
      if sqlerrm not like 'Exact dataset permissions and current evidence%' then
        raise;
      end if;
  end;

  insert into public.calendar_source_datasets (
    dataset_id, source_id, data_scope, dataset_kind, expected_endpoint_url,
    dataset_status, adapter_version, adapter_implemented_at,
    can_create_events, can_set_canonical_metadata
  )
  values (
    'us.bea.other-scope', 'us.bea', 'Test-only unrelated dataset scope',
    'release_schedule', 'https://apps.bea.gov/API/signup/release_dates.json',
    'implemented', 'test-adapter-v1', now(), true, true
  );
  insert into public.calendar_source_licenses (
    dataset_id, license_version, license_class, evidence_url, evidence_note,
    reviewed_at, review_due_at
  )
  values (
    'us.bea.other-scope', 'unapproved-test-scope', 'C',
    'https://www.bea.gov/news/schedule',
    'Test-only scope without an approved permission grant.',
    current_date, current_date + 30
  );

  begin
    update public.calendar_source_licenses
    set storage_permission_status = 'approved'
    where dataset_id = 'us.bea.other-scope' and is_current;
    raise exception 'Permission approval without verifiable evidence was accepted';
  exception
    when check_violation then null;
  end;

  begin
    perform public.ingest_calendar_schedule(
      'us.bea.other-scope', jsonb_build_array(
        jsonb_set(v_record, '{datasetId}', '"us.bea.other-scope"')
      ), 1, 'scheduled_live', v_evidence
    );
    raise exception 'A source-level permission was incorrectly reused for another dataset';
  exception
    when others then
      if sqlerrm not like 'Exact dataset permissions and current evidence%' then
        raise;
      end if;
  end;

  update public.calendar_source_licenses
  set license_class = 'A',
      storage_permission_status = 'approved',
      public_display_permission_status = 'approved',
      api_redistribution_permission_status = 'approved',
      terms_url = 'https://www.bea.gov/terms',
      evidence_note = 'Isolated SQL test fixture; not a real permission determination.',
      verified_at = now(),
      verified_by = 'isolated-test-only',
      review_due_at = current_date + 30,
      attribution_text = 'Test attribution; isolated fixture only.'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  select count(*) into v_count
  from public.calendar_source_license_audit
  where license_id = (
    select license_id from public.calendar_source_licenses
    where dataset_id = 'us.bea.release_schedule' and is_current
  );
  update public.calendar_source_licenses
  set evidence_note = evidence_note || ' audited test update'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  if (
    select count(*) from public.calendar_source_license_audit
    where license_id = (
      select license_id from public.calendar_source_licenses
      where dataset_id = 'us.bea.release_schedule' and is_current
    )
  ) <> v_count + 1 then
    raise exception 'Legitimate licence updates did not append an audit record';
  end if;
  begin
    update public.calendar_source_license_audit
    set actor = actor || '-modified'
    where license_id = (
      select license_id from public.calendar_source_licenses
      where dataset_id = 'us.bea.release_schedule' and is_current
    );
    raise exception 'Licence audit UPDATE was not rejected';
  exception
    when sqlstate '55000' then null;
  end;
  begin
    delete from public.calendar_source_license_audit
    where license_id = (
      select license_id from public.calendar_source_licenses
      where dataset_id = 'us.bea.release_schedule' and is_current
    );
    raise exception 'Licence audit DELETE was not rejected';
  exception
    when sqlstate '55000' then null;
  end;
  begin
    truncate table public.calendar_source_license_audit;
    raise exception 'Licence audit TRUNCATE was not rejected';
  exception
    when sqlstate '55000' then null;
  end;

  update public.calendar_source_datasets
  set dataset_status = 'disabled'
  where dataset_id = 'us.bea.release_schedule';
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', jsonb_build_array(v_record), 1,
      'scheduled_live', v_evidence
    );
    raise exception 'Disabled dataset ingestion was not rejected';
  exception
    when others then
      if sqlerrm not like 'Ingestion from a disabled dataset is forbidden%' then
        raise;
      end if;
  end;
  update public.calendar_source_datasets
  set dataset_status = 'implemented'
  where dataset_id = 'us.bea.release_schedule';
  if not exists (
    select 1 from public.api_calendar_sources
    where source_id = 'us.bea'
      and dataset_id = 'us.bea.release_schedule'
      and permission_approved
  ) or exists (
    select 1 from public.api_calendar_sources
    where source_id = 'us.bea'
      and dataset_id = 'us.bea.other-scope'
      and permission_approved
  ) then
    raise exception 'Source API view misrepresented dataset-scoped permission';
  end if;
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'api_calendar_sources'
      and column_name in (
        'evidence_url', 'evidence_note', 'verified_by', 'revocation_reason',
        'raw_payload', 'normalized_payload'
      )
  ) then
    raise exception 'Public source view exposes internal evidence or raw records';
  end if;
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and left(table_name, 4) = 'api_'
      and column_name in (
        'evidence_url', 'evidence_note', 'verified_by', 'revocation_reason',
        'raw_payload', 'normalized_payload'
      )
  ) then
    raise exception 'An API view exposes internal evidence or raw source payloads';
  end if;
  if (
    select ai_use_permission_status
    from public.calendar_source_licenses
    where dataset_id = 'us.bea.release_schedule' and is_current
  ) <> 'unresolved' then
    raise exception 'API redistribution approval was treated as AI-use approval';
  end if;
  update public.calendar_source_licenses
  set verified_at = now() + interval '1 day'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  if (select permission_approved from public.api_calendar_sources
      where dataset_id = 'us.bea.release_schedule') then
    raise exception 'Future-dated licence verification was treated as current approval';
  end if;
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', jsonb_build_array(v_record), 1,
      'manual_live_test', v_evidence
    );
    raise exception 'Future-dated licence verification authorized ingestion';
  exception
    when others then
      if sqlerrm not like 'Exact dataset permissions and current evidence%' then
        raise;
      end if;
  end;
  update public.calendar_source_licenses
  set verified_at = now()
  where dataset_id = 'us.bea.release_schedule' and is_current;

  update public.calendar_source_licenses
  set license_class = 'A',
      storage_permission_status = 'approved',
      public_display_permission_status = 'approved',
      api_redistribution_permission_status = 'approved',
      terms_url = 'https://www.bea.gov/terms',
      evidence_note = 'Isolated test evidence for the second dataset scope.',
      verified_at = now(),
      verified_by = 'isolated-test-only',
      review_due_at = current_date + 30,
      attribution_text = 'Test-only attribution for the second dataset scope.'
  where dataset_id = 'us.bea.other-scope' and is_current;
  update public.calendar_source_licenses
  set license_class = 'B',
      api_redistribution_permission_status = 'prohibited'
  where dataset_id = 'us.bea.other-scope' and is_current;
  if (select permission_approved from public.api_calendar_sources
      where dataset_id = 'us.bea.other-scope') then
    raise exception 'Display-only permission was presented as API approval';
  end if;
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.other-scope',
      jsonb_build_array(jsonb_set(v_record, '{datasetId}', '"us.bea.other-scope"')),
      1, 'manual_live_test', v_evidence
    );
    raise exception 'Display-only permission allowed API ingestion';
  exception
    when others then
      if sqlerrm not like 'Exact dataset permissions and current evidence%' then
        raise;
      end if;
  end;
  update public.calendar_source_licenses
  set license_class = 'A',
      api_redistribution_permission_status = 'approved'
  where dataset_id = 'us.bea.other-scope' and is_current;
  update public.calendar_source_datasets
  set can_set_canonical_metadata = false
  where dataset_id = 'us.bea.other-scope';
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.other-scope',
      jsonb_build_array(jsonb_set(v_record, '{datasetId}', '"us.bea.other-scope"')),
      1, 'manual_live_test', v_evidence
    );
    raise exception 'Dataset without canonical metadata authority was accepted';
  exception
    when others then
      if sqlerrm not like 'Dataset is not authorized to create canonical calendar events%' then
        raise;
      end if;
  end;

  update public.calendar_source_licenses
  set expires_at = now() - interval '1 minute'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', jsonb_build_array(v_record), 1,
      'scheduled_live', v_evidence
    );
    raise exception 'Expired permission was accepted for ingestion';
  exception
    when others then
      if sqlerrm not like 'Exact dataset permissions and current evidence%' then
        raise;
      end if;
  end;
  update public.calendar_source_licenses
  set expires_at = null
  where dataset_id = 'us.bea.release_schedule' and is_current;

  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule',
      jsonb_build_array(v_record),
      1,
      'manual_live_test',
      jsonb_set(v_evidence, '{bodySha256}', to_jsonb(repeat('a', 64)))
    );
    raise exception 'An arbitrary response digest was accepted';
  exception
    when others then
      if sqlerrm not like 'Live response body hash does not match%' then
        raise;
      end if;
  end;

  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', '[]'::jsonb, 1, 'scheduled_live',
      jsonb_set(v_evidence, '{recordCount}', '0')
    );
    raise exception 'Empty ingestion was not rejected';
  exception
    when others then
      if sqlerrm not like 'Empty ingestion cannot establish source health%' then
        raise;
      end if;
  end;

  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', jsonb_build_array(v_record), 1,
      'fixture', jsonb_set(v_evidence, '{origin}', '"fixture"')
    );
    raise exception 'Fixture-only ingestion was not rejected';
  exception
    when others then
      if sqlerrm not like 'Fixture ingestion is not accepted%' then
        raise;
      end if;
  end;

  if (select dataset_status from public.calendar_source_datasets
      where dataset_id = 'us.bea.release_schedule') <> 'implemented' then
    raise exception 'Failed, empty, or fixture ingestion changed connector state';
  end if;
  if (select operational_datasets from public.api_calendar_status) <> 0 then
    raise exception 'A fixture-only or failed ingestion marked a dataset operational';
  end if;
  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at,
    records_seen, records_persisted, response_evidence
  )
  values (
    'us.bea.release_schedule', 'us.bea', 'fixture', 'succeeded',
    1, now(), now(), 1, 1, '{"origin":"fixture","testOnly":true}'::jsonb
  );
  update public.calendar_source_datasets
  set dataset_status = 'operational',
      live_tested_at = now(),
      last_success_at = now()
  where dataset_id = 'us.bea.release_schedule';
  if (select operational_datasets from public.api_calendar_status) <> 0
     or (select operational from public.api_calendar_countries
         where country_code = 'US') then
    raise exception 'Fixture-only success incorrectly appears operational';
  end if;
  update public.calendar_source_datasets
  set dataset_status = 'implemented',
      live_tested_at = null,
      last_success_at = null
  where dataset_id = 'us.bea.release_schedule';

  insert into public.calendar_sources (
    source_id, country_code, publisher, source_role, official_url,
    access_method, authentication, update_frequency_note, rate_limit_note,
    evidence_status
  )
  values (
    'test.consensus', 'US', 'Isolated test consensus source', 'test only',
    'https://example.test/consensus', 'Test fixture', 'None',
    'Test fixture only', 'Not applicable', 'documented'
  );
  insert into public.calendar_source_datasets (
    dataset_id, source_id, data_scope, dataset_kind, expected_endpoint_url,
    dataset_status, adapter_version, adapter_implemented_at,
    can_create_events, can_set_canonical_metadata
  )
  values (
    'test.consensus.us', 'test.consensus', 'Isolated consensus test fixture',
    'indicator_series', 'https://example.test/consensus', 'implemented',
    'test-consensus-v1', now(), true, true
  );
  insert into public.calendar_source_licenses (
    dataset_id, license_version, license_class, storage_permission_status,
    public_display_permission_status, api_redistribution_permission_status,
    terms_url, evidence_url, evidence_note, reviewed_at, verified_at,
    verified_by, review_due_at, attribution_text
  )
  values (
    'test.consensus.us', 'isolated-test', 'A', 'approved', 'approved',
    'approved', 'https://example.test/terms', 'https://example.test/evidence',
    'Synthetic permission evidence for this isolated rollback test only.',
    current_date, now(), 'isolated-test-only', current_date + 30,
    'Synthetic consensus attribution; isolated fixture only.'
  );
  if not exists (
    select 1 from public.calendar_source_license_audit
    where license_id = (
      select license_id from public.calendar_source_licenses
      where dataset_id = 'test.consensus.us' and is_current
    )
      and action = 'insert'
  ) then
    raise exception 'Licence insertion was not recorded in the append-only audit';
  end if;

  insert into public.calendar_indicators (
    stable_key, country_code, name, category, unit
  )
  values ('us.test.gdp', 'US', 'Test GDP', 'growth', 'percent')
  returning indicator_id into v_indicator_id;
  insert into public.calendar_indicators (
    stable_key, country_code, name, category, unit
  )
  values ('us.test.cpi', 'US', 'Test CPI', 'prices', 'index')
  returning indicator_id into v_other_indicator_id;

  insert into public.calendar_indicator_sources (
    indicator_id, dataset_id, source_id, source_series_id,
    observation_role, is_primary
  )
  values
    (v_indicator_id, 'us.bea.release_schedule', 'us.bea', 'bea:gdp', 'official', true),
    (v_indicator_id, 'test.consensus.us', 'test.consensus', 'vendor:gdp', 'consensus', true),
    (v_indicator_id, 'us.bea.other-scope', 'us.bea', 'bea:gdp-other-scope', 'official', false),
    (v_other_indicator_id, 'us.bea.release_schedule', 'us.bea', 'bea:cpi', 'official', true);

  v_record := jsonb_set(v_record, '{indicatorId}', to_jsonb(v_indicator_id::text));
  v_record := jsonb_set(
    v_record,
    '{retrievedAt}',
    to_jsonb((now() - interval '3 minutes')::text)
  );
  v_ingest_result := public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_record), 1,
    'manual_live_test', v_evidence
  );
  v_run_id := (v_ingest_result->>'runId')::uuid;
  select event_id into v_event_id
  from public.calendar_event_source_identities
  where dataset_id = 'us.bea.release_schedule'
    and source_event_id = 'bea:gross-domestic-product:2026:1';
  insert into public.calendar_event_source_identities (
    dataset_id, source_id, source_event_id, event_id
  )
  values (
    'test.consensus.us', 'test.consensus', 'vendor:gdp:2026', v_event_id
  );

  v_consensus_record := jsonb_set(v_record, '{sourceId}', '"test.consensus"');
  v_consensus_record := jsonb_set(v_consensus_record, '{datasetId}', '"test.consensus.us"');
  v_consensus_record := jsonb_set(v_consensus_record, '{sourceEventId}', '"vendor:gdp:2026"');
  v_consensus_record := jsonb_set(v_consensus_record, '{referencePeriod}', '"2026-Q1"');
  v_consensus_record := jsonb_set(v_consensus_record, '{scheduledDate}', '"2026-04-29"');
  v_consensus_record := jsonb_set(v_consensus_record, '{scheduledAtUtc}', '"2026-04-29T16:30:00Z"');
  v_consensus_record := jsonb_set(v_consensus_record, '{sourceScheduledDate}', '"2026-04-29"');
  v_consensus_record := jsonb_set(v_consensus_record, '{retrievedAt}', to_jsonb(now()::text));
  v_consensus_evidence := jsonb_build_object(
    'origin', 'live',
    'endpointUrl', 'https://example.test/consensus',
    'httpStatus', 200,
    'receivedAt', now(),
    'bodySha256', encode(
      public.calendar_sha256(convert_to('{"test":"consensus"}', 'UTF8')),
      'hex'
    ),
    'responseBodyBase64', encode(convert_to('{"test":"consensus"}', 'UTF8'), 'base64'),
    'recordCount', 1,
    'adapterVersion', 'test-consensus-v1'
  );
  v_ingest_result := public.ingest_calendar_schedule(
    'test.consensus.us', jsonb_build_array(v_consensus_record), 1,
    'manual_live_test', v_consensus_evidence
  );
  v_consensus_run_id := (v_ingest_result->>'runId')::uuid;

  v_record := jsonb_set(
    v_record,
    '{retrievedAt}',
    to_jsonb((now() - interval '2 minutes')::text)
  );
  perform public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_record), 1,
    'manual_live_test', v_evidence
  );

  v_record := jsonb_set(v_record, '{name}', '"Unauthorized title overwrite"');
  v_record := jsonb_set(v_record, '{scheduledDate}', '"2026-04-30"');
  v_record := jsonb_set(v_record, '{scheduledAtUtc}', '"2026-04-30T16:30:00Z"');
  v_record := jsonb_set(v_record, '{sourceScheduledDate}', '"2026-04-30"');
  v_record := jsonb_set(v_record, '{sourcePublishedAt}', '"2026-04-30T16:30:00Z"');
  v_record := jsonb_set(
    v_record,
    '{sourceRawRecord,releaseDate}',
    '"2026-04-30T12:30:00-04:00"'
  );
  v_record := jsonb_set(
    v_record,
    '{retrievedAt}',
    to_jsonb((now() - interval '1 minute')::text)
  );
  v_ingest_result := public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_record), 1,
    'scheduled_live', v_evidence
  );
  v_run_id := (v_ingest_result->>'runId')::uuid;
  v_observation_run_id := v_run_id;

  select count(*) into v_count
  from public.calendar_events
  where canonical_key = 'us.bea.release_schedule:bea:gdp:2026:1';
  if v_count <> 1 then
    raise exception 'Stable source identity created a duplicate canonical event';
  end if;
  select count(*) into v_count
  from public.calendar_event_schedules
  where dataset_id = 'us.bea.release_schedule'
    and source_event_id = 'bea:gross-domestic-product:2026:1';
  if v_count <> 2 then
    raise exception 'Moved release did not preserve both schedule versions';
  end if;
  if (select event_name from public.calendar_events where event_id = v_event_id)
     <> 'Gross Domestic Product' then
    raise exception 'Ingestion overwrote canonical event metadata without authority';
  end if;
  if not exists (
    select 1 from public.calendar_event_schedules
    where event_id = v_event_id
      and source_published_at = '2026-04-30T16:30:00Z'::timestamptz
  ) then
    raise exception 'Source publication timestamp was not retained';
  end if;

  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, time_precision, event_status, payload_hash, retrieved_at
    )
    values (
      v_event_id, 'us.bea.release_schedule', 'us.fred-alfred',
      'bea:gross-domestic-product:2026:1', v_run_id, '2026-05-01',
      'date', 'scheduled', repeat('c', 64), now()
    );
    raise exception 'Mismatched dataset/source identity was accepted';
  exception
    when foreign_key_violation then null;
  end;

  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, time_precision, event_status, payload_hash, retrieved_at
    )
    values (
      gen_random_uuid(), 'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_run_id, '2026-05-01',
      'date', 'scheduled', repeat('d', 64), now()
    );
    raise exception 'Mismatched event_id/source_event_id identity was accepted';
  exception
    when foreign_key_violation then null;
  end;

  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at
  )
  values (
    'us.bea.other-scope', 'us.bea', 'fixture', 'succeeded', 1, now(), now()
  )
  returning run_id into v_other_run_id;
  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, time_precision, event_status, payload_hash, retrieved_at
    )
    values (
      v_event_id, 'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_other_run_id, '2026-05-02',
      'date', 'scheduled', repeat('e', 64), now()
    );
    raise exception 'Schedule with a run from another dataset was accepted';
  exception
    when foreign_key_violation then null;
  end;
  begin
    insert into public.calendar_event_source_records (
      dataset_id, source_id, source_event_id, event_id, run_id,
      payload_hash, raw_payload, normalized_payload, retrieved_at
    )
    values (
      'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_event_id, v_other_run_id,
      repeat('f', 64), '{}'::jsonb, '{}'::jsonb, now()
    );
    raise exception 'Source record with a run from another dataset was accepted';
  exception
    when foreign_key_violation then null;
  end;
  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at
  )
  values (
    'ca.statcan.registry', 'ca.statcan', 'fixture', 'succeeded', 1, now(), now()
  )
  returning run_id into v_other_source_run_id;
  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, time_precision, event_status, payload_hash, retrieved_at
    )
    values (
      v_event_id, 'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_other_source_run_id, '2026-05-05',
      'date', 'scheduled', repeat('6', 64), now()
    );
    raise exception 'Schedule with a run from another source was accepted';
  exception
    when foreign_key_violation then null;
  end;
  begin
    insert into public.calendar_event_source_records (
      dataset_id, source_id, source_event_id, event_id, run_id,
      payload_hash, raw_payload, normalized_payload, retrieved_at
    )
    values (
      'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_event_id, v_other_source_run_id,
      repeat('7', 64), '{}'::jsonb, '{}'::jsonb, now()
    );
    raise exception 'Source record with a run from another source was accepted';
  exception
    when foreign_key_violation then null;
  end;

  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, source_timezone, time_precision, event_status,
      payload_hash, retrieved_at
    )
    values (
      v_event_id, 'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_run_id, '2026-05-03',
      'America/New_York', 'date', 'scheduled', repeat('a', 64), now()
    );
    raise exception 'Date-only schedule with a timezone was accepted';
  exception
    when check_violation then null;
  end;
  begin
    insert into public.calendar_event_schedules (
      event_id, dataset_id, source_id, source_event_id, run_id,
      scheduled_date, source_utc_offset, time_precision, event_status,
      payload_hash, retrieved_at
    )
    values (
      v_event_id, 'us.bea.release_schedule', 'us.bea',
      'bea:gross-domestic-product:2026:1', v_run_id, '2026-05-04',
      '-04:00', 'date', 'scheduled', repeat('b', 64), now()
    );
    raise exception 'Date-only schedule with a UTC offset was accepted';
  exception
    when check_violation then null;
  end;

  v_other_record := jsonb_set(v_record, '{name}', '"Gross Domestic Product"');
  v_other_record := jsonb_set(
    v_other_record,
    '{sourceEventId}',
    '"bea:gross-domestic-product:2026:2"'
  );
  v_other_record := jsonb_set(v_other_record, '{scheduledDate}', '"2026-07-30"');
  v_other_record := jsonb_set(v_other_record, '{scheduledAtUtc}', '"2026-07-30T16:30:00Z"');
  v_other_record := jsonb_set(v_other_record, '{sourceScheduledDate}', '"2026-07-30"');
  v_other_record := jsonb_set(v_other_record, '{referencePeriod}', '"2026-Q2"');
  v_other_record := jsonb_set(v_other_record, '{sourcePublishedAt}', 'null');
  v_other_record := jsonb_set(
    v_other_record,
    '{sourceRawRecord}',
    '{"name":"Gross Domestic Product","releaseDate":"2026-07-30T12:30:00-04:00"}'::jsonb
  );
  v_other_record := jsonb_set(v_other_record, '{retrievedAt}', to_jsonb(now()::text));
  v_ingest_result := public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_other_record), 1,
    'manual_live_test', v_evidence
  );
  v_run_id := (v_ingest_result->>'runId')::uuid;
  v_other_event_run_id := v_run_id;
  if (select dataset_status from public.calendar_source_datasets
      where dataset_id = 'us.bea.release_schedule') <> 'live_tested'
     or (select operational_datasets from public.api_calendar_status) <> 0 then
    raise exception 'Manual test or one scheduled run incorrectly marked a dataset operational';
  end if;
  select event_id into v_other_event_id
  from public.calendar_event_source_identities
  where dataset_id = 'us.bea.release_schedule'
    and source_event_id = 'bea:gross-domestic-product:2026:2';
  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, retrieved_at, payload_hash
  )
  values (
    v_other_event_run_id, v_indicator_id, v_other_event_id, 'bea:gross-domestic-product:2026:2',
    'us.bea.release_schedule', 'us.bea', 'test:gdp:actual', 'v3',
    'actual', '2026-07-30', '2026-Q2',
    99, 'percent', 'reported', now(), repeat('9', 64)
  )
  returning observation_id into v_cross_event_observation_id;

  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, source_published_at, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
    'us.bea.release_schedule', 'us.bea',
    'test:gdp:actual', 'v1', 'actual', '2026-04-29', '2026-Q1',
    2.1, 'percent', 'reported', '2026-04-29T16:30:00Z',
    '2026-04-29T17:00:00Z', repeat('1', 64)
  )
  returning observation_id into v_old_observation_id;
  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, source_published_at, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
    'us.bea.release_schedule', 'us.bea',
    'test:gdp:actual', 'v2', 'actual', '2026-04-29', '2026-Q1',
    2.2, 'percent', 'reported', '2026-04-29T16:35:00Z',
    '2026-04-29T17:05:00Z', repeat('2', 64)
  )
  returning observation_id into v_new_observation_id;

  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, source_metadata, source_published_at,
    retrieved_at, payload_hash
  )
  values (
    v_consensus_run_id, v_indicator_id, v_event_id, 'vendor:gdp:2026',
    'test.consensus.us', 'test.consensus',
    'test:gdp:consensus', 'v1', 'consensus', '2026-04-29', '2026-Q1',
    2.4, 'percent', 'reported',
    '{"forecast_provider":"Synthetic isolated test source"}'::jsonb,
    '2026-04-29T17:06:00Z', '2026-04-29T17:07:00Z', repeat('3', 64)
  )
  returning observation_id into v_consensus_observation_id;

  begin
    insert into public.calendar_observations (
      run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, reference_period,
      value, unit, value_status, retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
      'us.bea.release_schedule', 'us.bea',
      'test:gdp:wrong-period', 'v1', 'actual', '2026-04-29', '2026-Q2',
      10, 'percent', 'reported', now(), repeat('5', 64)
    );
    raise exception 'Observation with the wrong reference period was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation reference period does not match%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observations (
      run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, reference_period,
      value, unit, value_status, retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_other_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
      'us.bea.release_schedule', 'us.bea',
      'test:gdp:wrong-indicator', 'v1', 'actual', '2026-04-29', '2026-Q1',
      10, 'percent', 'reported', now(), repeat('6', 64)
    );
    raise exception 'Observation with an unrelated indicator was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation dataset is not registered%'
         and sqlerrm not like 'Observation indicator does not match%'
         and sqlstate <> '23503' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observations (
      run_id, indicator_id, event_id, source_event_id, dataset_id, source_id,
      source_observation_id, source_version, observation_type,
      observation_date, reference_period, value, unit, value_status,
      retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:2',
      'us.bea.release_schedule', 'us.bea', 'test:gdp:wrong-event-identity',
      'v1', 'actual', '2026-04-29', '2026-Q1', 1.1, 'percent',
      'reported', now(), repeat('4', 64)
    );
    raise exception 'Observation with another event identity was accepted';
  exception
    when foreign_key_violation then null;
  end;
  begin
    insert into public.calendar_observations (
      run_id, indicator_id, event_id, source_event_id, dataset_id, source_id,
      source_observation_id, source_version, observation_type,
      observation_date, reference_period, value, unit, value_status,
      retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
      'us.bea.other-scope', 'us.bea', 'test:gdp:wrong-dataset-identity',
      'v1', 'actual', '2026-04-29', '2026-Q1', 1.1, 'percent',
      'reported', now(), repeat('5', 64)
    );
    raise exception 'Observation with another dataset identity was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation requires a successful, response-verified live ingestion run%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observations (
      indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:missing-run', 'v1', 'actual', '2026-04-29',
      1.2, 'reported', now(), repeat('8', 64)
    );
    raise exception 'Observation without an ingestion run was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation requires a successful, response-verified live ingestion run%' then
        raise;
      end if;
  end;

  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at,
    records_seen, records_persisted, response_evidence
  )
  values (
    'us.bea.release_schedule', 'us.bea', 'fixture', 'succeeded',
    1, now(), now(), 1, 1, '{"origin":"fixture","testOnly":true}'::jsonb
  )
  returning run_id into v_fixture_run_id;
  begin
    insert into public.calendar_observations (
      run_id, indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      v_fixture_run_id, v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:fixture', 'v1', 'actual', '2026-04-29',
      1.2, 'reported', now(), repeat('9', 64)
    );
    raise exception 'Fixture-run observation was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation requires a successful, response-verified live ingestion run%' then
        raise;
      end if;
  end;
  if exists (
    select 1 from public.api_calendar_observations
    where source_observation_id = 'test:gdp:fixture'
  ) then
    raise exception 'Fixture observation was exposed through the public observation view';
  end if;

  insert into public.calendar_ingestion_runs (
    dataset_id, source_id, run_mode, status, attempt, started_at, finished_at,
    records_seen, records_persisted, response_evidence
  )
  values (
    'us.bea.release_schedule', 'us.bea', 'scheduled_live', 'succeeded',
    1, now(), now(), 1, 1,
    jsonb_build_object(
      'origin', 'live',
      'endpointUrl', 'https://apps.bea.gov/API/signup/release_dates.json',
      'httpStatus', 200,
      'receivedAt', now(),
      'bodySha256', repeat('x', 64),
      'adapterVersion', 'bea-release-schedule-v1'
    )
  )
  returning run_id into v_unverified_run_id;
  begin
    update public.calendar_ingestion_runs
    set response_evidence_verified = true
    where run_id = v_unverified_run_id;
    raise exception 'Unverified run was allowed to claim verified evidence';
  exception
    when check_violation then null;
  end;
  begin
    insert into public.calendar_observations (
      run_id, indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      v_unverified_run_id, v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:unverified', 'v1', 'actual', '2026-04-29',
      1.2, 'reported', now(), repeat('a', 64)
    );
    raise exception 'Observation linked to an unverified run was accepted';
  exception
    when others then
      if sqlerrm not like 'Observation requires a successful, response-verified live ingestion run%' then
        raise;
      end if;
  end;
  if exists (
    select 1 from public.api_calendar_observations
    where source_observation_id = 'test:gdp:unverified'
  ) then
    raise exception 'Unverified observation was exposed through the public observation view';
  end if;

  begin
    insert into public.calendar_observations (
      run_id, indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:missing-with-number', 'v1', 'actual', '2026-04-29',
      1.2, 'missing', now(), repeat('7', 64)
    );
    raise exception 'Non-reported status with a numeric value was accepted';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.calendar_observations (
      run_id, indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      v_observation_run_id, v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:reported-null', 'v1', 'actual', '2026-04-29',
      null, 'reported', now(), repeat('8', 64)
    );
    raise exception 'Reported status without a numeric value was accepted';
  exception
    when check_violation then null;
  end;

  insert into public.calendar_observations (
    run_id, indicator_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, value,
    value_status, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_indicator_id, 'us.bea.release_schedule', 'us.bea',
    'test:gdp:unavailable', 'v1', 'actual', '2026-04-29',
    null, 'unavailable', now(), repeat('f', 64)
  );
  if not exists (
    select 1 from public.calendar_observations
    where source_observation_id = 'test:gdp:unavailable'
      and value is null and value_status = 'unavailable'
  ) then
    raise exception 'Unavailable observation state was not preserved';
  end if;

  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
    'us.bea.release_schedule', 'us.bea',
    'test:gdp:previous', 'previous-v1', 'previous', '2026-04-29', '2026-Q1',
    1.8, 'percent', 'reported', '2026-04-29T17:10:00Z', repeat('a', 64)
  )
  returning observation_id into v_wrong_type_observation_id;
  insert into public.calendar_observations (
    run_id, indicator_id, event_id, source_event_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_indicator_id, v_event_id, 'bea:gross-domestic-product:2026:1',
    'us.bea.release_schedule', 'us.bea',
    'test:gdp:revised-previous', 'v1', 'revised_previous', '2026-04-29',
    '2026-Q1', 1.7, 'percent', 'reported',
    '2026-04-29T17:12:00Z', repeat('c', 64)
  );

  insert into public.calendar_observations (
    run_id, indicator_id, dataset_id, source_id, source_observation_id,
    source_version, observation_type, observation_date, reference_period,
    value, unit, value_status, retrieved_at, payload_hash
  )
  values (
    v_observation_run_id, v_other_indicator_id, 'us.bea.release_schedule', 'us.bea',
    'test:cpi:actual', 'v1', 'actual', '2026-04-29', '2026-Q1',
    101, 'index', 'reported', '2026-04-29T17:11:00Z', repeat('b', 64)
  )
  returning observation_id into v_other_indicator_observation_id;

  insert into public.calendar_observation_revisions (
    indicator_id, dataset_id, source_id, source_observation_id,
    observation_type, reference_period, previous_observation_id,
    revised_observation_id, revision_timestamp, revision_reason
  )
  values (
    v_indicator_id, 'us.bea.release_schedule', 'us.bea', 'test:gdp:actual',
    'actual', '2026-Q1', v_old_observation_id, v_new_observation_id,
    now(), 'Isolated test revision'
  );
  if not exists (
    select 1 from public.api_calendar_observations
    where observation_id = v_old_observation_id
  ) or not exists (
    select 1 from public.api_calendar_observations
    where observation_id = v_new_observation_id
  ) or not exists (
    select 1 from public.api_calendar_revisions
    where source_observation_id = 'test:gdp:actual'
  ) then
    raise exception 'Verified live observations and their revision were not published under valid permission';
  end if;
  update public.calendar_ingestion_runs
  set response_evidence_verified = false
  where run_id = v_observation_run_id;
  if exists (
    select 1 from public.api_calendar_observations
    where observation_id in (v_old_observation_id, v_new_observation_id)
  ) or exists (
    select 1 from public.api_calendar_revisions
    where source_observation_id = 'test:gdp:actual'
  ) then
    raise exception 'Unverified ingestion provenance remained visible for observations or revisions';
  end if;
  update public.calendar_ingestion_runs
  set response_evidence_verified = true
  where run_id = v_observation_run_id;
  if (select value from public.calendar_observations
      where observation_id = v_old_observation_id) <> 2.1
     or (select value from public.calendar_observations
         where observation_id = v_new_observation_id) <> 2.2 then
    raise exception 'Revision insertion overwrote historical observation values';
  end if;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:actual', 'actual', '2026-Q1',
      v_old_observation_id, v_wrong_type_observation_id, now()
    );
    raise exception 'Revision with mismatched observation type was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision rows must share%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:actual', 'actual', '2026-Q1',
      v_old_observation_id, v_cross_event_observation_id, now()
    );
    raise exception 'Revision connecting two calendar events was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision rows must share%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:actual', 'actual', '2026-Q1',
      v_old_observation_id, v_other_indicator_observation_id, now()
    );
    raise exception 'Revision with mismatched indicator was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision rows must share%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'wrong-source-observation-id', 'actual', '2026-Q1',
      v_old_observation_id, v_new_observation_id, now()
    );
    raise exception 'Revision with mismatched source identity was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision metadata does not match%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.fred-alfred',
      'test:gdp:actual', 'actual', '2026-Q1',
      v_old_observation_id, v_new_observation_id, now()
    );
    raise exception 'Revision with mismatched source id was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision metadata does not match%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.release_schedule', 'us.bea',
      'test:gdp:actual', 'actual', '2026-Q2',
      v_old_observation_id, v_new_observation_id, now()
    );
    raise exception 'Revision with mismatched reference period was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision metadata does not match%' then
        raise;
      end if;
  end;

  begin
    insert into public.calendar_observation_revisions (
      indicator_id, dataset_id, source_id, source_observation_id,
      observation_type, reference_period, previous_observation_id,
      revised_observation_id, revision_timestamp
    )
    values (
      v_indicator_id, 'us.bea.other-scope', 'us.bea',
      'test:gdp:actual', 'actual', '2026-Q1',
      v_old_observation_id, v_new_observation_id, now()
    );
    raise exception 'Revision from a different dataset identity was accepted';
  exception
    when others then
      if sqlerrm not like 'Revision metadata does not match%'
         and sqlerrm not like 'Revision rows must share%' then
        raise;
      end if;
  end;

  select actual, consensus_forecast into v_actual, v_consensus
  from public.api_calendar_events
  where event_id = v_event_id;
  if v_actual is distinct from 2.2 then
    raise exception 'Actual observation selection did not choose the matching event/version';
  end if;
  if v_consensus is distinct from 2.4 then
    raise exception 'Consensus selection did not choose the licensed matching observation';
  end if;
  select previous, revised_previous into v_previous, v_revised
  from public.api_calendar_events
  where event_id = v_event_id;
  if v_previous is distinct from 1.8 or v_revised is distinct from 1.7 then
    raise exception 'Previous and revised-previous observations were not selected separately';
  end if;
  if exists (
    select 1 from public.api_calendar_events
    where event_id = v_event_id
      and economiclab_forecast is not null
  ) then
    raise exception 'Consensus was misrepresented as an EconomicLab forecast';
  end if;

  v_other_record := jsonb_set(v_other_record, '{retrievedAt}', to_jsonb(now()::text));
  perform public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_other_record), 1,
    'scheduled_live', v_evidence
  );
  if (select dataset_status from public.calendar_source_datasets
      where dataset_id = 'us.bea.release_schedule') <> 'operational'
     or (select operational_datasets from public.api_calendar_status) <> 1
     or not (select operational from public.api_calendar_countries
             where country_code = 'US')
     or not (select operational from public.api_calendar_sources
             where dataset_id = 'us.bea.release_schedule') then
    raise exception 'Source, country and overall operational status disagree after validated runs';
  end if;

  perform public.record_calendar_ingestion_failure(
    'us.bea.release_schedule', 'isolated_test_failure',
    'Synthetic failed scheduled run', 1, 0
  );
  if (select operational_datasets from public.api_calendar_status) <> 0
     or (select operational from public.api_calendar_countries
         where country_code = 'US')
     or (select operational from public.api_calendar_sources
         where dataset_id = 'us.bea.release_schedule') then
    raise exception 'Failed latest scheduled ingestion retained operational status';
  end if;
  v_other_record := jsonb_set(v_other_record, '{retrievedAt}', to_jsonb(now()::text));
  perform public.ingest_calendar_schedule(
    'us.bea.release_schedule', jsonb_build_array(v_other_record), 1,
    'scheduled_live', v_evidence
  );
  if (select operational_datasets from public.api_calendar_status) <> 1
     or not (select operational from public.api_calendar_countries
             where country_code = 'US') then
    raise exception 'Validated ingestion did not restore fresh operational status';
  end if;

  update public.calendar_source_datasets
  set last_success_at = now() - interval '2 days'
  where dataset_id = 'us.bea.release_schedule';
  if (select operational_datasets from public.api_calendar_status) <> 0
     or (select operational from public.api_calendar_countries
         where country_code = 'US')
     or (select operational from public.api_calendar_sources
         where dataset_id = 'us.bea.release_schedule')
     or (select dataset_status from public.api_calendar_sources
         where dataset_id = 'us.bea.release_schedule') <> 'stale' then
    raise exception 'Stale persisted operational state was exposed as current';
  end if;
  update public.calendar_source_datasets
  set last_success_at = now()
  where dataset_id = 'us.bea.release_schedule';

  update public.calendar_source_licenses
  set expires_at = now() - interval '1 minute'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  if (select permission_approved from public.api_calendar_sources
      where dataset_id = 'us.bea.release_schedule')
     or (select operational_datasets from public.api_calendar_status) <> 0
     or (select operational from public.api_calendar_countries
         where country_code = 'US')
     or exists (
       select 1 from public.api_calendar_observations
       where observation_id in (v_old_observation_id, v_new_observation_id)
     )
     or exists (
       select 1 from public.api_calendar_revisions
       where source_observation_id = 'test:gdp:actual'
     ) then
    raise exception 'Expired permission remained operational or published observations/revisions';
  end if;
  update public.calendar_source_licenses
  set expires_at = null
  where dataset_id = 'us.bea.release_schedule' and is_current;

  update public.calendar_source_licenses
  set revoked_at = now(),
      revoked_by = 'isolated-test-only',
      revocation_reason = 'Verify revocation invalidates the dataset permission'
  where dataset_id = 'us.bea.release_schedule' and is_current;
  if exists (
    select 1 from public.api_calendar_sources
    where dataset_id = 'us.bea.release_schedule' and permission_approved
  ) or exists (
    select 1 from public.api_calendar_sources
    where dataset_id = 'us.bea.release_schedule' and operational
  ) or exists (
    select 1 from public.api_calendar_events
    where event_id = v_event_id
  ) or exists (
    select 1 from public.api_calendar_observations
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.api_calendar_revisions
    where dataset_id = 'us.bea.release_schedule'
  ) or (select operational_datasets from public.api_calendar_status) <> 0
    or (select operational from public.api_calendar_countries
        where country_code = 'US') then
    raise exception 'Revoked permission still publishes source, event, observation, or revision data';
  end if;
  select count(*) into v_count
  from public.calendar_source_license_audit
  where license_id = (
    select license_id from public.calendar_source_licenses
    where dataset_id = 'us.bea.release_schedule' and is_current
  );
  if v_count < 2 then
    raise exception 'Permission approval and revocation were not audited';
  end if;

  insert into public.calendar_data_quality_checks (
    dataset_id, source_id, event_id, check_name, status, severity, details
  )
  values (
    'us.bea.release_schedule', 'us.bea', v_event_id,
    'test-event-quality-check', 'warning', 'medium',
    '{"privateSourceDetail":"purge-this-event-check"}'::jsonb
  );
  insert into public.calendar_data_quality_checks (
    dataset_id, source_id, observation_id, check_name, status, severity, details
  )
  values (
    'us.bea.release_schedule', 'us.bea', v_old_observation_id,
    'test-observation-quality-check', 'failed', 'high',
    '{"privateSourceDetail":"purge-this-observation-check"}'::jsonb
  );

  insert into public.calendar_events (
    canonical_key, country_code, indicator_id, event_name, category,
    metadata_dataset_id
  )
  values (
    'test:owned-event-without-identity', 'US', v_indicator_id,
    'Owned event without source identity', 'growth', 'us.bea.release_schedule'
  )
  returning event_id into v_owned_event_without_identity_id;
  insert into public.calendar_event_source_identities (
    dataset_id, source_id, source_event_id, event_id
  )
  values (
    'test.consensus.us', 'test.consensus',
    'consensus:reference-to-owned-event', v_owned_event_without_identity_id
  );

  begin
    insert into public.calendar_data_quality_checks (
      dataset_id, source_id, event_id, check_name, status, severity
    )
    values (
      'us.bea.other-scope', 'us.bea', v_event_id,
      'mismatched-dataset-check', 'warning', 'low'
    );
    raise exception 'Data-quality check accepted an event from another dataset';
  exception
    when others then
      if sqlerrm not like 'Data-quality event does not belong%' then
        raise;
      end if;
  end;

  insert into public.calendar_data_deletion_requests (
    dataset_id, requested_by, reason, retention_basis,
    audit_retention_permitted, status, approved_by, approved_at
  )
  values (
    'us.bea.release_schedule', 'isolated-test-only',
    'Test dataset cleanup', 'Synthetic test retention basis',
    true, 'approved', 'isolated-test-only', now()
  )
  returning request_id into v_deletion_request_id;
  begin
    perform public.purge_calendar_dataset(v_deletion_request_id);
    raise exception 'Deletion removed an event still shared with another dataset';
  exception
    when others then
      if sqlerrm not like 'Shared event identities must be reconciled%' then
        raise;
      end if;
  end;
  delete from public.calendar_observations
  where dataset_id = 'test.consensus.us' and event_id = v_event_id;
  delete from public.calendar_event_source_identities
  where dataset_id = 'test.consensus.us' and event_id = v_event_id;
  begin
    perform public.purge_calendar_dataset(v_deletion_request_id);
    raise exception 'Purge deleted a canonical event still referenced by another dataset';
  exception
    when others then
      if sqlerrm not like 'Shared event identities must be reconciled%' then
        raise;
      end if;
  end;
  if not exists (
    select 1 from public.calendar_events
    where event_id = v_owned_event_without_identity_id
      and metadata_dataset_id = 'us.bea.release_schedule'
  ) then
    raise exception 'Blocked purge deleted an event owned by the requested dataset';
  end if;
  delete from public.calendar_event_source_identities
  where dataset_id = 'test.consensus.us'
    and event_id = v_owned_event_without_identity_id;
  begin
    perform public.purge_calendar_dataset(v_deletion_request_id);
    raise exception 'Injected failure did not abort the purge';
  exception
    when others then
      if sqlerrm <> 'Forced purge failure for rollback test' then
        raise;
      end if;
  end;
  if not exists (
    select 1 from public.calendar_event_source_records
    where dataset_id = 'us.bea.release_schedule'
  ) or not exists (
    select 1 from public.calendar_data_quality_checks
    where dataset_id = 'us.bea.release_schedule'
  ) or not exists (
    select 1 from public.calendar_ingestion_runs
    where dataset_id = 'us.bea.release_schedule'
  ) or not exists (
    select 1 from public.calendar_events
    where event_id = v_owned_event_without_identity_id
  ) or exists (
    select 1 from public.calendar_data_deletion_audit
    where request_id = v_deletion_request_id
  ) or (
    select status from public.calendar_data_deletion_requests
    where request_id = v_deletion_request_id
  ) <> 'approved' then
    raise exception 'Failed purge left partial deletions or completion state';
  end if;
  if (
    select dataset_id from public.calendar_data_deletion_requests
    where request_id = v_deletion_request_id
  ) is distinct from 'us.bea.release_schedule'
     or (
       select reason from public.calendar_data_deletion_requests
       where request_id = v_deletion_request_id
     ) is distinct from 'Test dataset cleanup' then
    raise exception 'Failed purge did not roll back request details';
  end if;

  drop trigger test_calendar_purge_completion_failure
    on public.calendar_data_deletion_requests;
  drop function public.test_fail_calendar_purge_completion();

  v_purge_result := public.purge_calendar_dataset(v_deletion_request_id);
  if v_purge_result->>'status' is distinct from 'completed'
     or v_purge_result->>'auditRetained' is distinct from 'true'
     or (v_purge_result->>'qualityChecksDeleted')::integer is distinct from 2
     or coalesce((v_purge_result->>'indicatorSourcesDeleted')::integer, 0) < 1
     or coalesce((v_purge_result->>'ingestionRunsDeleted')::integer, 0) < 1 then
    raise exception 'Purge did not report complete dataset-scoped deletion';
  end if;
  if exists (
    select 1 from public.calendar_event_source_records
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_event_schedules
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_observations
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_observation_revisions
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_event_source_identities
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_indicator_sources
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_data_quality_checks
    where dataset_id = 'us.bea.release_schedule'
       or event_id = v_event_id
  ) or exists (
    select 1 from public.calendar_ingestion_errors
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_ingestion_runs
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_events
    where metadata_dataset_id = 'us.bea.release_schedule'
       or event_id = v_owned_event_without_identity_id
  ) or exists (
    select 1 from public.api_calendar_events
    where event_id = v_event_id
  ) then
    raise exception 'Approved dataset deletion left dataset-specific content';
  end if;
  if not exists (
    select 1 from public.calendar_data_deletion_audit
    where request_id = v_deletion_request_id
      and deleted_quality_checks = 2
      and deleted_event_identities > 0
      and deleted_indicator_sources > 0
      and deleted_ingestion_runs > 0
  ) then
    raise exception 'Permitted deletion audit was not retained';
  end if;
  if not exists (
    select 1 from public.calendar_source_licenses
    where dataset_id = 'us.bea.release_schedule'
      and evidence_note is not null
      and evidence_url is not null
  ) or (
    select count(*) from public.calendar_source_license_audit
    where license_id = (
      select license_id from public.calendar_source_licenses
      where dataset_id = 'us.bea.release_schedule' and is_current
    )
  ) < 2 then
    raise exception 'Private licence evidence or compliance audit history was incorrectly removed';
  end if;
  if not exists (
    select 1 from public.calendar_source_datasets
    where dataset_id = 'test.consensus.us'
  ) or not exists (
    select 1 from public.calendar_indicator_sources
    where dataset_id = 'test.consensus.us'
  ) then
    raise exception 'Purge removed another dataset registry or indicator mapping';
  end if;
  if (select dataset_status from public.calendar_source_datasets
      where dataset_id = 'us.bea.release_schedule') <> 'disabled' then
    raise exception 'Purged dataset was not retained as a disabled registry entry';
  end if;
  if exists (
    select 1 from public.api_calendar_sources
    where dataset_id = 'us.bea.release_schedule' and operational
  ) or (select operational_datasets from public.api_calendar_status) <> 0 then
    raise exception 'Purged dataset remained operational in public status views';
  end if;
  begin
    perform public.record_calendar_ingestion_failure(
      'us.bea.release_schedule', 'post_purge_test',
      'Must not be recorded after purge', 1, 0
    );
    raise exception 'Disabled dataset accepted a new ingestion failure record';
  exception
    when others then
      if sqlerrm <> 'Disabled dataset cannot record ingestion failures' then
        raise;
      end if;
  end;
  if exists (
    select 1 from public.calendar_ingestion_runs
    where dataset_id = 'us.bea.release_schedule'
  ) or exists (
    select 1 from public.calendar_ingestion_errors
    where dataset_id = 'us.bea.release_schedule'
  ) then
    raise exception 'Disabled dataset acquired new ingestion history after purge';
  end if;
  v_purge_result := public.purge_calendar_dataset(v_deletion_request_id);
  if v_purge_result->>'status' is distinct from 'already_completed'
     or v_purge_result->>'auditRetained' is distinct from 'true'
     or (select count(*) from public.calendar_data_deletion_audit
         where request_id = v_deletion_request_id) <> 1 then
    raise exception 'Repeated purge was not an idempotent no-op';
  end if;

  insert into public.calendar_data_deletion_requests (
    dataset_id, requested_by, reason, retention_basis,
    audit_retention_permitted, status, approved_by, approved_at
  )
  values (
    'us.bea.other-scope', 'isolated-test-only',
    'Related private request detail', 'No request retention permitted',
    false, 'approved', 'isolated-test-only', now()
  )
  returning request_id into v_related_deletion_request_id;
  insert into public.calendar_data_deletion_requests (
    dataset_id, requested_by, reason, retention_basis,
    audit_retention_permitted, status, approved_by, approved_at, denied_reason
  )
  values (
    'us.bea.other-scope', 'isolated-test-only',
    'Private request detail to scrub', 'No deletion-audit retention permitted',
    false, 'approved', 'isolated-test-only', now(), 'Private denial detail'
  )
  returning request_id into v_unretained_deletion_request_id;
  v_purge_result := public.purge_calendar_dataset(v_unretained_deletion_request_id);
  if v_purge_result->>'status' is distinct from 'completed'
     or v_purge_result->>'auditRetained' is distinct from 'false' then
    raise exception 'Purge retained deletion audit without permission';
  end if;
  if exists (
    select 1 from public.calendar_data_deletion_audit
    where request_id = v_unretained_deletion_request_id
  ) or exists (
    select 1 from public.calendar_data_deletion_audit
    where request_id = v_related_deletion_request_id
  ) or exists (
    select 1 from public.calendar_data_deletion_requests
    where request_id = v_unretained_deletion_request_id
      and (
        dataset_id is not null
        or requested_by is not null
        or reason is not null
        or retention_basis is not null
        or approved_by is not null
        or denied_reason is not null
      )
  ) or not exists (
    select 1 from public.calendar_data_deletion_requests
    where request_id = v_related_deletion_request_id
      and status = 'denied'
      and dataset_id is null
      and requested_by is null
      and reason is null
      and retention_basis is null
      and approved_by is null
      and approved_at is null
  ) then
    raise exception 'Unpermitted related deletion request details or audit were retained';
  end if;
  if not exists (
    select 1 from public.calendar_source_licenses
    where dataset_id = 'us.bea.other-scope'
      and evidence_note is not null
  ) or not exists (
    select 1 from public.calendar_source_license_audit a
    join public.calendar_source_licenses l using (license_id)
    where l.dataset_id = 'us.bea.other-scope'
  ) then
    raise exception 'Compliance evidence was removed with dataset content';
  end if;
  v_purge_result := public.purge_calendar_dataset(v_unretained_deletion_request_id);
  if v_purge_result->>'status' is distinct from 'already_completed'
     or v_purge_result->>'auditRetained' is distinct from 'false' then
    raise exception 'Repeated unretained purge did not return a stable no-op result';
  end if;

  begin
    perform public.purge_calendar_dataset(gen_random_uuid());
    raise exception 'Unapproved deletion request was accepted';
  exception
    when others then
      if sqlerrm not like 'Only an approved deletion request%' then
        raise;
      end if;
  end;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform 1 from public.calendar_events limit 1;
    raise exception 'Anonymous role can read a calendar base table';
  exception
    when insufficient_privilege then null;
  end;
  if has_function_privilege(current_user, 'public.ingest_calendar_schedule(text,jsonb,integer,public.calendar_run_mode,jsonb)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.record_calendar_ingestion_failure(text,text,text,integer,integer)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.purge_calendar_dataset(uuid)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.validate_calendar_observation()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.reject_calendar_history_update()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.audit_calendar_source_license()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.calendar_sha256(bytea)', 'EXECUTE') then
    raise exception 'Anonymous role has a privileged calendar function grant';
  end if;
  begin
    perform 1 from public.api_calendar_events limit 1;
    raise exception 'Anonymous role can read a Worker API view';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.api_calendar_sources limit 1;
    raise exception 'Anonymous role can read the source API view directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.api_calendar_observations limit 1;
    raise exception 'Anonymous role can read the Worker observation view directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.api_calendar_revisions limit 1;
    raise exception 'Anonymous role can read the Worker revision view directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.internal_calendar_dataset_permissions limit 1;
    raise exception 'Anonymous role can read private licence evidence';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_source_licenses limit 1;
    raise exception 'Anonymous role can read the licence table';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_source_license_audit limit 1;
    raise exception 'Anonymous role can read private licence audit records after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_data_quality_checks limit 1;
    raise exception 'Anonymous role can read private quality-check details after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_event_source_records limit 1;
    raise exception 'Anonymous role can read raw source records';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', '[]'::jsonb, 1, 'fixture', '{}'::jsonb
    );
    raise exception 'Anonymous role can execute calendar ingestion';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.record_calendar_ingestion_failure(
      'us.bea.release_schedule', 'test', 'test', 1, 0
    );
    raise exception 'Anonymous role can execute failure logging';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.purge_calendar_dataset('00000000-0000-0000-0000-000000000000');
    raise exception 'Anonymous role can execute administrative purge';
  exception
    when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role authenticated;
do $$
begin
  begin
    perform 1 from public.api_calendar_sources limit 1;
    raise exception 'Authenticated application role can read the public calendar API view';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.api_calendar_observations limit 1;
    raise exception 'Authenticated role can read the Worker observation view directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.api_calendar_revisions limit 1;
    raise exception 'Authenticated role can read the Worker revision view directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.internal_calendar_dataset_permissions limit 1;
    raise exception 'Authenticated application role can read private licence evidence';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_source_license_audit limit 1;
    raise exception 'Authenticated role can read private licence audit records after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_data_quality_checks limit 1;
    raise exception 'Authenticated role can read private quality-check details after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_source_licenses limit 1;
    raise exception 'Authenticated role can read the licence table';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_event_source_records limit 1;
    raise exception 'Authenticated role can read raw source records';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.ingest_calendar_schedule(
      'us.bea.release_schedule', '[]'::jsonb, 1, 'fixture', '{}'::jsonb
    );
    raise exception 'Authenticated role can execute calendar ingestion';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.record_calendar_ingestion_failure(
      'us.bea.release_schedule', 'test', 'test', 1, 0
    );
    raise exception 'Authenticated role can execute failure logging';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform public.purge_calendar_dataset('00000000-0000-0000-0000-000000000000');
    raise exception 'Authenticated role can execute administrative purge';
  exception
    when insufficient_privilege then null;
  end;
  if has_function_privilege(current_user, 'public.ingest_calendar_schedule(text,jsonb,integer,public.calendar_run_mode,jsonb)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.record_calendar_ingestion_failure(text,text,text,integer,integer)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.purge_calendar_dataset(uuid)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.validate_calendar_observation()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.reject_calendar_history_update()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.audit_calendar_source_license()', 'EXECUTE')
     or has_function_privilege(current_user, 'public.calendar_sha256(bytea)', 'EXECUTE') then
    raise exception 'Authenticated role has a privileged calendar function grant';
  end if;
end;
$$;
reset role;

set local role service_role;
do $$
begin
  perform 1 from public.api_calendar_status;
  perform 1 from public.api_calendar_observations;
  perform 1 from public.api_calendar_revisions;
  perform 1 from public.internal_calendar_dataset_permissions limit 1;
  if not has_function_privilege(
    current_user,
    'public.ingest_calendar_schedule(text,jsonb,integer,public.calendar_run_mode,jsonb)',
    'EXECUTE'
  ) or not has_function_privilege(
    current_user,
    'public.record_calendar_ingestion_failure(text,text,text,integer,integer)',
    'EXECUTE'
  ) then
    raise exception 'Worker role lacks required ingestion RPC permissions';
  end if;
  if has_function_privilege(
    current_user,
    'public.purge_calendar_dataset(uuid)',
    'EXECUTE'
  ) then
    raise exception 'Worker role can execute administrative purge';
  end if;
  if has_function_privilege(
    current_user,
    'public.validate_calendar_observation()',
    'EXECUTE'
  ) or has_function_privilege(
    current_user,
    'public.calendar_sha256(bytea)',
    'EXECUTE'
  ) or has_function_privilege(
    current_user,
    'public.reject_calendar_history_update()',
    'EXECUTE'
  ) or has_function_privilege(
    current_user,
    'public.audit_calendar_source_license()',
    'EXECUTE'
  ) then
    raise exception 'Worker role can execute an internal validation or hash function';
  end if;
  begin
    perform 1 from public.calendar_source_licenses limit 1;
    raise exception 'Worker role has direct permission-table access';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_source_license_audit limit 1;
    raise exception 'Worker role can read private licence audit records after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_data_quality_checks limit 1;
    raise exception 'Worker role can read private quality-check details after purge';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_event_source_records limit 1;
    raise exception 'Worker role has direct raw source-record access';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_events limit 1;
    raise exception 'Worker role has direct calendar base-table access';
  exception
    when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_observations limit 1;
    raise exception 'Worker role has direct observation-table access';
  exception
    when insufficient_privilege then null;
  end;
  begin
    insert into public.calendar_observations (
      run_id, indicator_id, dataset_id, source_id, source_observation_id,
      source_version, observation_type, observation_date, value,
      value_status, retrieved_at, payload_hash
    )
    values (
      gen_random_uuid(), gen_random_uuid(), 'us.bea.release_schedule', 'us.bea',
      'forbidden-worker-observation', 'v1', 'actual', current_date,
      1, 'reported', now(), repeat('a', 64)
    );
    raise exception 'Worker role can insert calendar observations directly';
  exception
    when insufficient_privilege then null;
  end;
  begin
    update public.calendar_events set event_name = 'Unauthorized overwrite';
    raise exception 'Worker role can overwrite canonical event metadata';
  exception
    when insufficient_privilege then null;
  end;
end;
$$;
reset role;

rollback;
