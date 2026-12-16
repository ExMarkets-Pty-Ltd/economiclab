import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleNetlifyFunction } from "../worker/functions/index.mjs";
import {
  COUNTRIES,
  SOURCES,
} from "../worker/calendar/registry.mjs";
import {
  fetchBeaSchedule,
  parseBeaSchedule,
} from "../worker/calendar/adapters/bea.mjs";
import { normalizeScheduleRecord } from "../worker/calendar/normalize.mjs";
import {
  ADAPTERS,
  executeAdapterWithRetry,
  isPublicIngestionAllowed,
  retryDelayMs,
  runCalendarIngestion,
  runRegisteredAdapters,
} from "../worker/calendar/ingestion.mjs";

const DATABASE_ENV = {
  PUBLIC_CALENDAR_DATABASE_URL: "https://calendar-project.supabase.co",
  PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY: "test-service-role-secret",
};

function request(path, method = "GET") {
  return new Request(`https://economiclab.test${path}`, { method });
}

function response(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function liveEvidence(recordCount = 1, responseBody = '{"test":"fixture-only"}') {
  const bytes = Buffer.from(responseBody, "utf8");
  return {
    origin: "live",
    endpointUrl: "https://apps.bea.gov/API/signup/release_dates.json",
    httpStatus: 200,
    receivedAt: new Date().toISOString(),
    bodySha256: createHash("sha256").update(bytes).digest("hex"),
    responseBodyBase64: bytes.toString("base64"),
    recordCount,
    adapterVersion: "bea-release-schedule-v1",
  };
}

function approvedDatasetPermissions(overrides = {}) {
  const reviewDueAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  return {
    source_id: "us.bea",
    dataset_id: "us.bea.release_schedule",
    dataset_status: "implemented",
    license_class: "A",
    storage_permission_status: "approved",
    public_display_permission_status: "approved",
    api_redistribution_permission_status: "approved",
    ai_use_permission_status: "unresolved",
    terms_url: "https://www.bea.gov/terms",
    evidence_url: "https://www.bea.gov/news/schedule",
    evidence_note: "Verified dataset-specific permission evidence.",
    verified_at: new Date().toISOString(),
    verified_by: "EconomicLab reviewer",
    review_due_at: reviewDueAt,
    expires_at: null,
    attribution_text: "Source: U.S. Bureau of Economic Analysis",
    revoked_at: null,
    ...overrides,
  };
}

test("the API routes are dispatched by the existing Worker function router", async () => {
  const result = await handleNetlifyFunction(request("/v1/status"), {}, {});
  assert.ok(result instanceof Response);
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), {
    error: {
      code: "database_not_configured",
      message: "The independent public calendar database is not configured.",
    },
  });
});

test("unconfigured database returns explicit errors without success-shaped empty data", async () => {
  for (const path of [
    "/v1/calendar/events",
    "/v1/calendar/countries",
    "/v1/calendar/sources",
    "/v1/indicators",
    "/v1/status",
  ]) {
    const result = await handleNetlifyFunction(request(path), {}, {});
    assert.equal(result.status, 503, path);
    assert.equal((await result.json()).error.code, "database_not_configured", path);
  }
});

test("all documented v1 resources dispatch to their independent database views", async () => {
  const indicatorId = "123e4567-e89b-42d3-a456-426614174000";
  const paths = [
    "/v1/calendar/events?limit=1",
    `/v1/calendar/events/${indicatorId}`,
    "/v1/calendar/countries",
    "/v1/calendar/sources",
    "/v1/indicators?limit=1",
    `/v1/indicators/${indicatorId}`,
    `/v1/indicators/${indicatorId}/observations?type=actual`,
    `/v1/indicators/${indicatorId}/revisions?type=revised_previous`,
    "/v1/status",
  ];
  const resources = [];
  for (const path of paths) {
    const result = await handleNetlifyFunction(
      request(path),
      DATABASE_ENV,
      {
        fetchImpl: async (input) => {
          resources.push(new URL(input).pathname.split("/").at(-1));
          return response([{
            event_id: indicatorId,
            indicator_id: indicatorId,
            actual: null,
            consensus_forecast: null,
          }], 200, { "Content-Range": "0-0/1" });
        },
      },
    );
    assert.equal(result.status, 200, path);
    const payload = await result.json();
    assert.equal(payload.schemaVersion, "1.0", path);
  }
  assert.deepEqual(resources, [
    "api_calendar_events",
    "api_calendar_events",
    "api_calendar_countries",
    "api_calendar_sources",
    "api_calendar_indicators",
    "api_calendar_indicators",
    "api_calendar_observations",
    "api_calendar_revisions",
    "api_calendar_status",
  ]);
});

test("public source responses omit internal licence evidence and raw payload fields", async () => {
  const result = await handleNetlifyFunction(
    request("/v1/calendar/sources"),
    DATABASE_ENV,
    {
      fetchImpl: async () => response([{
        ...approvedDatasetPermissions(),
        evidence_url: "https://private.example/evidence",
        evidence_note: "Private review notes",
        verified_by: "internal reviewer",
        revocation_reason: "private reason",
        raw_payload: { secret: "raw source data" },
      }]),
    },
  );
  const payload = await result.json();
  const source = payload.data[0];
  assert.equal(result.status, 200);
  for (const field of [
    "evidence_url",
    "evidence_note",
    "verified_by",
    "revocation_reason",
    "raw_payload",
  ]) {
    assert.equal(Object.hasOwn(source, field), false, field);
  }
  assert.equal(JSON.stringify(payload).includes("Private review notes"), false);
  assert.equal(JSON.stringify(payload).includes("raw source data"), false);
});

test("an AI endpoint is not exposed by the public calendar API", async () => {
  let databaseRequests = 0;
  const result = await handleNetlifyFunction(
    request("/v1/ai/calendar"),
    DATABASE_ENV,
    { fetchImpl: async () => { databaseRequests += 1; return response([]); } },
  );
  assert.equal(result.status, 404);
  assert.equal(databaseRequests, 0);
});

test("events validate filters and pagination before reaching the database", async () => {
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return response([]);
  };
  for (const path of [
    "/v1/calendar/events?country=XX",
    "/v1/calendar/events?from=2026-02-30",
    "/v1/calendar/events?from=",
    "/v1/calendar/events?from=2026-01-01&to=2027-02-02",
    "/v1/calendar/events?limit=101",
    "/v1/calendar/events?offset=",
    "/v1/calendar/events?country=US&country=CA",
    "/v1/calendar/events?unknown=value",
  ]) {
    const result = await handleNetlifyFunction(
      request(path),
      DATABASE_ENV,
      { fetchImpl },
    );
    assert.equal(result.status, 400, path);
  }
  assert.equal(requests, 0);
});

test("event filters, pagination, and API key stay server-side", async () => {
  let databaseUrl;
  let requestInit;
  const result = await handleNetlifyFunction(
    request("/v1/calendar/events?country=us&currency=usd&from=2026-01-01&to=2026-12-31&impact=high&limit=2&offset=2"),
    DATABASE_ENV,
    {
      fetchImpl: async (input, init) => {
        databaseUrl = new URL(input);
        requestInit = init;
        return response(
          [{ event_id: "event-1", actual: null, consensus_forecast: null }],
          200,
          { "Content-Range": "2-2/3" },
        );
      },
    },
  );
  const payload = await result.json();

  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.equal(result.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(payload.pagination.total, 3);
  assert.equal(payload.pagination.nextOffset, null);
  assert.equal(payload.pagination.previousOffset, 0);
  assert.equal(databaseUrl.pathname, "/rest/v1/api_calendar_events");
  assert.equal(databaseUrl.searchParams.get("country_code"), "eq.US");
  assert.equal(databaseUrl.searchParams.get("currency"), "eq.USD");
  assert.equal(databaseUrl.searchParams.get("impact"), "eq.high");
  assert.equal(
    databaseUrl.searchParams.get("and"),
    "(scheduled_date.gte.2026-01-01,scheduled_date.lte.2026-12-31)",
  );
  assert.equal(databaseUrl.searchParams.get("limit"), "2");
  assert.equal(databaseUrl.searchParams.get("offset"), "2");
  assert.equal(requestInit.headers.apikey, DATABASE_ENV.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY);
  assert.equal(JSON.stringify(payload).includes(DATABASE_ENV.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY), false);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), null);
});

test("calendar data and dataset permission responses are never served from stale caches", async () => {
  for (const path of [
    "/v1/calendar/events",
    "/v1/calendar/sources",
    "/v1/calendar/countries",
    "/v1/indicators/123e4567-e89b-42d3-a456-426614174000/observations",
  ]) {
    const result = await handleNetlifyFunction(
      request(path),
      DATABASE_ENV,
      { fetchImpl: async () => response([]) },
    );
    assert.equal(result.status, 200, path);
    assert.equal(result.headers.get("Cache-Control"), "no-store", path);
  }
});

test("item routes reject malformed identifiers and return 404 for absent records", async () => {
  let calls = 0;
  const invalid = await handleNetlifyFunction(
    request("/v1/calendar/events/not-a-uuid"),
    DATABASE_ENV,
    { fetchImpl: async () => { calls += 1; return response([]); } },
  );
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);

  const absent = await handleNetlifyFunction(
    request("/v1/indicators/123e4567-e89b-42d3-a456-426614174000"),
    DATABASE_ENV,
    { fetchImpl: async () => { calls += 1; return response([]); } },
  );
  assert.equal(absent.status, 404);
  assert.equal(calls, 1);
});

test("database failures are explicit and do not disclose the service key or upstream body", async () => {
  const result = await handleNetlifyFunction(
    request("/v1/calendar/countries"),
    DATABASE_ENV,
    {
      fetchImpl: async () =>
        response({ error: `invalid key: ${DATABASE_ENV.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY}` }, 500),
    },
  );
  const body = await result.text();
  assert.equal(result.status, 500);
  assert.equal(body.includes(DATABASE_ENV.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY), false);
  assert.equal(body.includes("invalid key"), false);
});

test("calendar routes preserve upstream 4xx, 429, and 5xx statuses", async () => {
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    const result = await handleNetlifyFunction(
      request("/v1/calendar/countries"),
      DATABASE_ENV,
      {
        fetchImpl: async () => response(
          { error: "private upstream response" },
          status,
          status === 429 ? { "Retry-After": "30" } : {},
        ),
      },
    );
    assert.equal(result.status, status);
    assert.equal((await result.text()).includes("private upstream response"), false);
  }
});

test("database URLs outside the configured Supabase project host are rejected", async () => {
  let calls = 0;
  const result = await handleNetlifyFunction(
    request("/v1/status"),
    {
      PUBLIC_CALENDAR_DATABASE_URL: "https://attacker.example",
      PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY: "must-not-be-sent",
    },
    { fetchImpl: async () => { calls += 1; return response([]); } },
  );
  assert.equal(result.status, 500);
  assert.equal((await result.json()).error.code, "database_configuration_invalid");
  assert.equal(calls, 0);
});

test("BEA schedule normalization preserves date-only events and UTC values without invented fields", () => {
  const records = parseBeaSchedule(
    {
      "Gross Domestic Product": {
        release_dates: ["2026-04-29T12:30:00-04:00", "2026-07-30"],
      },
    },
    "2026-04-01T00:00:00.000Z",
  );

  assert.equal(records.length, 2);
  assert.equal(records[0].scheduledAtUtc, "2026-04-29T16:30:00.000Z");
  assert.equal(records[0].sourceUtcOffset, "-04:00");
  assert.equal(records[0].sourceTimezone, null);
  assert.equal(records[0].timePrecision, "second");
  assert.equal(records[0].impact, "unknown");
  assert.equal(records[0].actual, null);
  assert.equal(records[0].consensusForecast, null);
  assert.equal(records[0].previous, null);
  assert.equal(records[0].revisedPrevious, null);
  assert.equal(records[0].economicLabForecast, null);
  assert.equal(records[0].sourcePublishedAt, null);
  assert.equal(records[1].scheduledDate, "2026-07-30");
  assert.equal(records[1].scheduledAtUtc, null);
  assert.equal(records[1].timePrecision, "date");
  assert.deepEqual(records[1].sourceRawRecord, {
    name: "Gross Domestic Product",
    releaseDate: "2026-07-30",
  });
});

test("date-only normalization rejects any invented local time or timezone", () => {
  const record = {
    sourceId: "us.bea",
    datasetId: "us.bea.release_schedule",
    sourceEventId: "bea:gdp:2026:1",
    countryCode: "US",
    currency: "USD",
    name: "Gross Domestic Product",
    scheduledDate: "2026-04-29",
    timePrecision: "date",
  };
  assert.throws(
    () => normalizeScheduleRecord({ ...record, sourceTimezone: "America/New_York" }),
    /Date-only schedules cannot include a time or timezone/,
  );
  assert.throws(
    () => normalizeScheduleRecord({ ...record, sourceUtcOffset: "-04:00" }),
    /Date-only schedules cannot include a time or timezone/,
  );
  assert.throws(
    () => normalizeScheduleRecord({ ...record, scheduledAtUtc: "2026-04-29T16:30:00Z" }),
    /Date-only schedules cannot include a time or timezone/,
  );
});

test("BEA rescheduling retains a source-specific occurrence identity", () => {
  const original = parseBeaSchedule({
    "Gross Domestic Product": { release_dates: ["2026-04-29T12:30:00-04:00"] },
  });
  const moved = parseBeaSchedule({
    "Gross Domestic Product": { release_dates: ["2026-04-30T12:30:00-04:00"] },
  });

  assert.equal(original[0].sourceEventId, moved[0].sourceEventId);
  assert.equal(original[0].datasetId, "us.bea.release_schedule");
});

test("BEA adapter rejects malformed date entries instead of silently ingesting partial data", () => {
  assert.throws(
    () => parseBeaSchedule({ CPI: { release_dates: [null] } }),
    /non-string date/,
  );
  assert.throws(
    () => parseBeaSchedule({ CPI: { release_dates: ["not-a-date"] } }),
    /invalid date/,
  );
  assert.throws(
    () => parseBeaSchedule({ CPI: { release_dates: ["2026-02-31T12:30:00Z"] } }),
    /valid calendar date/,
  );
  assert.throws(
    () => parseBeaSchedule({ CPI: { release_dates: ["2026-02-01TbadZ"] } }),
    /invalid timestamp|invalid local time/,
  );
});

test("BEA response evidence hashes and carries the exact fetched bytes", async () => {
  const body = '{\n  "Gross Domestic Product": { "release_dates": ["2026-04-29"] }\n}\n';
  const bytes = Buffer.from(body, "utf8");
  const result = await fetchBeaSchedule({
    fetchImpl: async () => new Response(bytes, { status: 200 }),
    now: () => new Date("2026-04-01T00:00:00.000Z"),
  });
  assert.equal(
    result.evidence.bodySha256,
    createHash("sha256").update(bytes).digest("hex"),
  );
  assert.equal(
    Buffer.from(result.evidence.responseBodyBase64, "base64").toString("utf8"),
    body,
  );
});

test("retry uses capped exponential backoff and reports final failure", async () => {
  const delays = [];
  let attempts = 0;
  const result = await executeAdapterWithRetry(
    async () => {
      attempts += 1;
      throw new Error("temporary upstream failure");
    },
    {},
    {
      maxAttempts: 3,
      random: () => 0,
      sleep: async (delay) => delays.push(delay),
    },
  );
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [750, 1500]);
  assert.equal(retryDelayMs(10, () => 1), 60000);
  assert.deepEqual(result, {
    status: "failed",
    attempts: 3,
    error: "temporary upstream failure",
  });
});

test("adapter results cannot treat empty or fixture-only payloads as live success", async () => {
  const empty = await executeAdapterWithRetry(
    async () => ({
      records: [],
      evidence: liveEvidence(0),
    }),
    {},
    { maxAttempts: 1 },
  );
  const fixture = await executeAdapterWithRetry(
    async () => ({
      records: [{}],
      evidence: {
        ...liveEvidence(),
        origin: "fixture",
        endpointUrl: "https://apps.bea.gov/API/signup/release_dates.json",
      },
    }),
    {},
    { maxAttempts: 1 },
  );

  assert.equal(empty.status, "failed");
  assert.match(empty.error, /empty live dataset/);
  assert.equal(fixture.status, "failed");
  assert.match(fixture.error, /invalid or non-live response evidence/);
});

test("adapter response evidence rejects an arbitrary body digest", async () => {
  const evidence = liveEvidence();
  evidence.bodySha256 = "a".repeat(64);
  const result = await executeAdapterWithRetry(
    async () => ({ records: [{}], evidence }),
    {},
    { maxAttempts: 1 },
  );
  assert.equal(result.status, "failed");
  assert.match(result.error, /hash does not match the fetched bytes/);
});

test("adapter response evidence rejects stale receipt timestamps", async () => {
  const evidence = liveEvidence();
  evidence.receivedAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
  const result = await executeAdapterWithRetry(
    async () => ({ records: [{}], evidence }),
    {},
    { maxAttempts: 1 },
  );
  assert.equal(result.status, "failed");
  assert.match(result.error, /invalid or non-live response evidence/);
});

test("public ingestion requires verified permission evidence for the exact dataset", () => {
  assert.equal(
    isPublicIngestionAllowed(approvedDatasetPermissions()),
    true,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      public_display_permission_status: "conditional",
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      terms_url: null,
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      license_class: "C",
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      dataset_id: null,
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      revoked_at: new Date().toISOString(),
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      verified_at: new Date(Date.now() + 60_000).toISOString(),
    }),
    false,
  );
  assert.equal(
    isPublicIngestionAllowed({
      ...approvedDatasetPermissions(),
      ai_use_permission_status: "unresolved",
    }),
    true,
  );
});

test("all ten economies and registered sources remain permission-unapproved by default", () => {
  assert.equal(COUNTRIES.length, 10);
  assert.equal(SOURCES.length, 26);
  assert.ok(COUNTRIES.every((country) => country.code && country.currency));
  assert.ok(SOURCES.every((source) =>
    source.licenseClass === "C"
  ));
});

test("scheduled ingestion is an explicit no-op until an independent database is configured", async () => {
  const result = await runCalendarIngestion({}, {
    fetchImpl: async () => assert.fail("Must not contact an upstream source without database configuration"),
  });
  assert.deepEqual(result, {
    status: "skipped",
    reason: "database_not_configured",
    sources: [],
  });
});

test("scheduled ingestion persists only after live parsing and explicit rights approval", async () => {
  const calls = [];
  const result = await runCalendarIngestion(DATABASE_ENV, {
    fetchImpl: async (input, init = {}) => {
      const url = new URL(input);
      calls.push({ url, init });
      if (url.pathname === "/rest/v1/internal_calendar_dataset_permissions") {
        return response([approvedDatasetPermissions()]);
      }
      if (url.href === "https://apps.bea.gov/API/signup/release_dates.json") {
        return response({
          "Gross Domestic Product": {
            release_dates: ["2026-04-29T12:30:00-04:00"],
          },
        });
      }
      if (url.pathname === "/rest/v1/rpc/ingest_calendar_schedule") {
        const body = JSON.parse(init.body);
        assert.equal(body.p_dataset_id, "us.bea.release_schedule");
        assert.equal(body.p_records.length, 1);
        assert.equal(body.p_records[0].datasetId, "us.bea.release_schedule");
        assert.equal(body.p_records[0].actual, null);
        assert.equal(body.p_records[0].consensusForecast, null);
        assert.equal(body.p_run_mode, "scheduled_live");
        assert.equal(body.p_run_evidence.origin, "live");
        assert.equal(body.p_run_evidence.recordCount, 1);
        assert.equal(body.p_run_evidence.responseBodyBase64.length > 0, true);
        return response({ runId: "test-run", status: "succeeded" });
      }
      assert.fail(`Unexpected request: ${url.href}`);
    },
    retryOptions: { sleep: async () => {}, random: () => 0 },
  });

  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.sources.map((source) => source.status), ["succeeded"]);
  assert.equal(calls.length, 3);
  const databaseCalls = calls.filter(({ url }) => url.hostname === "calendar-project.supabase.co");
  assert.equal(databaseCalls.length, 2);
  assert.ok(databaseCalls.every(({ init }) =>
    init.headers?.apikey === DATABASE_ENV.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY
  ));
  assert.equal(calls.find(({ url }) => url.hostname === "apps.bea.gov").init.headers.apikey, undefined);
});

test("disabled datasets are explicitly skipped without contacting the source", async () => {
  let upstreamRequests = 0;
  const result = await runCalendarIngestion(DATABASE_ENV, {
    fetchImpl: async (input) => {
      const url = new URL(input);
      if (url.pathname === "/rest/v1/internal_calendar_dataset_permissions") {
        return response([approvedDatasetPermissions({ dataset_status: "disabled" })]);
      }
      if (url.hostname === "apps.bea.gov") upstreamRequests += 1;
      return response({ status: "failed" }, 500);
    },
  });

  assert.equal(result.status, "skipped");
  assert.equal(result.sources[0].status, "disabled");
  assert.equal(upstreamRequests, 0);
});

test("one source outage is reported as partial without blocking another source", async () => {
  const failingAdapter = async () => {
    throw new Error("fixture provider unavailable");
  };
  ADAPTERS.set("ca.statcan.registry", failingAdapter);
  try {
    const result = await runCalendarIngestion(DATABASE_ENV, {
      fetchImpl: async (input, init = {}) => {
        const url = new URL(input);
        if (url.pathname === "/rest/v1/internal_calendar_dataset_permissions") {
          return response([
            approvedDatasetPermissions(),
            approvedDatasetPermissions({
              source_id: "ca.statcan",
              dataset_id: "ca.statcan.registry",
            }),
          ]);
        }
        if (url.href === "https://apps.bea.gov/API/signup/release_dates.json") {
          return response({
            "Gross Domestic Product": {
              release_dates: ["2026-04-29T12:30:00-04:00"],
            },
          });
        }
        if (url.pathname === "/rest/v1/rpc/ingest_calendar_schedule") {
          return response({ status: "succeeded" });
        }
        if (url.pathname === "/rest/v1/rpc/record_calendar_ingestion_failure") {
          return response({ status: "failed" });
        }
        assert.fail(`Unexpected request: ${url.href}`);
      },
      retryOptions: { sleep: async () => {}, random: () => 0 },
    });

    assert.equal(result.status, "partial");
    assert.deepEqual(result.sources.map(({ status }) => status), ["succeeded", "failed"]);
  } finally {
    ADAPTERS.delete("ca.statcan.registry");
  }
});

test("unapproved sources are not contacted by the adapter runner", async () => {
  const results = await runRegisteredAdapters(
    [{
      sourceId: "us.bea",
      datasetId: "us.bea.release_schedule",
      storagePermissionStatus: "unresolved",
      publicDisplayPermissionStatus: "unresolved",
      apiRedistributionPermissionStatus: "unresolved",
    }],
    { fetchImpl: async () => assert.fail("Unlicensed source must not be fetched") },
  );
  assert.deepEqual(results, [{
    sourceId: "us.bea",
    datasetId: "us.bea.release_schedule",
    status: "blocked_by_license",
  }]);
});
