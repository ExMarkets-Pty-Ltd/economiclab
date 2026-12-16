import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BOE_RATE_HISTORY_URL,
  BOC_OBSERVATIONS_URL,
  BOC_SERIES_METADATA_URL,
  fetchBocV39079,
  fetchBoeBankRateHistory,
  parseBocV39079Observations,
  parseBoeBankRateHistory,
  parseEcbDepositFacilityCsv,
} from "../worker/rates/adapters.mjs";
import { RateIngestionError } from "../worker/rates/errors.mjs";
import {
  getCurrentCentralBankRates,
  normalizeRateObservation,
  rateObservationDisposition,
} from "../worker/rates/normalize.mjs";
import { retryAfterMs, runCentralBankRatesIngestion } from "../worker/rates/ingestion.mjs";
import {
  callCalendarRpc,
  CalendarDatabaseError,
  selectCalendarRows,
} from "../worker/calendar/database.mjs";
import { persistRateObservations } from "../worker/rates/database.mjs";
import { RATE_SOURCES } from "../worker/rates/sources.mjs";

const FIXTURES = new URL("./fixtures/central-bank-rates/", import.meta.url);
const VERIFIED_AT = "2026-12-12T14:00:00.000Z";
const DATABASE_ENV = {
  PUBLIC_CALENDAR_DATABASE_URL: "https://rates-test.supabase.co",
  PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY: "test-service-role-key",
};
const boeHtml = readFileSync(new URL("boe-bank-rate.html", FIXTURES), "utf8");
const bocPayload = JSON.parse(
  readFileSync(new URL("boc-v39079.json", FIXTURES), "utf8"),
);
const ecbCsv = readFileSync(new URL("ecb-deposit-facility.csv", FIXTURES), "utf8");

function boeHtmlWithRows(rows) {
  const rowsHtml = rows
    .map(([date, rate]) => `<tr><td>${date}</td><td>${rate}</td></tr>`)
    .join("");
  return boeHtml.replace(
    /(<tbody\b[^>]*>)[\s\S]*?(<\/tbody>)/i,
    (_match, openingTag, closingTag) => `${openingTag}${rowsHtml}${closingTag}`,
  );
}

function successAdapter(records, source) {
  return async () => ({
    records,
    evidence: {
      verifiedAt: VERIFIED_AT,
      parserVersion: source.parserVersion,
      requests: [{
        endpointUrl: source.endpointUrl,
        httpStatus: 200,
        bodySha256: "a".repeat(64),
        recordCount: records.length,
      }],
    },
  });
}

async function pilotRecords() {
  return new Map([
    ["gb.bank-of-england", await parseBoeBankRateHistory(boeHtml, VERIFIED_AT)],
    ["ca.bank-of-canada", await parseBocV39079Observations(bocPayload, VERIFIED_AT)],
    ["ea.ecb", await parseEcbDepositFacilityCsv(ecbCsv, VERIFIED_AT)],
  ]);
}

function textResponse(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function logger() {
  return {
    entries: [],
    info(_message, value) {
      this.entries.push(value);
    },
    error(_message, value) {
      this.entries.push(value);
    },
  };
}

async function runSingleSource(adapter, persist, overrides = {}) {
  const source = RATE_SOURCES[0];
  const records = (await pilotRecords()).get(source.id);
  const persistedFailures = [];
  const result = await runCentralBankRatesIngestion({}, {
    adapters: new Map([[source.id, adapter ?? successAdapter(records, source)]]),
    persistRateObservations: persist,
    recordRateIngestionFailure: async ({ attempts, error }) => {
      persistedFailures.push({ attempts, error });
    },
    logger: logger(),
    now: () => new Date(VERIFIED_AT),
    ...overrides,
  });
  return { result, persistedFailures };
}

async function runRpcIngestion(fetchImpl, overrides = {}) {
  const source = RATE_SOURCES[0];
  const records = (await pilotRecords()).get(source.id);
  const failures = [];
  const result = await runCentralBankRatesIngestion(DATABASE_ENV, {
    adapters: new Map([[source.id, successAdapter(records, source)]]),
    fetchImpl,
    recordRateIngestionFailure: async ({ attempts, error }) => {
      failures.push({ attempts, error });
    },
    logger: logger(),
    now: () => new Date(VERIFIED_AT),
    ...overrides,
  });
  return { result, failures };
}

test("pilot sources identify only the approved measures and exact ECB deposit facility series", () => {
  assert.deepEqual(
    RATE_SOURCES.map(({ id, currencyCode, measureCode }) => [
      id,
      currencyCode,
      measureCode,
    ]),
    [
      ["gb.bank-of-england", "GBP", "IUDBEDR"],
      ["ca.bank-of-canada", "CAD", "V39079"],
      ["ea.ecb", "EUR", "FM.B.U2.EUR.4F.KR.DFR.LEV"],
    ],
  );
  assert.match(RATE_SOURCES[2].measureName, /Deposit facility/);
  assert.doesNotMatch(RATE_SOURCES[2].measureCode, /MRR_FR|MLF/);
});

test("BoE rejects an ambiguous future-looking year in the first row", async () => {
  for (const shortYear of ["00", "27", "49"]) {
    const html = boeHtmlWithRows([
      [`18 Dec ${shortYear}`, "4.00"],
      ["05 Nov 26", "3.75"],
    ]);
    await assert.rejects(
      parseBoeBankRateHistory(html, VERIFIED_AT),
      /invalid date or rate/,
    );
  }
});

test("BoE does not turn a future-looking year historical after a current-year row", async () => {
  const html = boeHtmlWithRows([
    ["05 Nov 26", "4.00"],
    ["18 Dec 49", "3.75"],
  ]);
  await assert.rejects(parseBoeBankRateHistory(html, VERIFIED_AT), /invalid date or rate/);
});

test("BoE interprets the official 2000-to-1999 rollover in descending order", async () => {
  const html = boeHtmlWithRows([
    ["05 Nov 26", "4.00"],
    ["10 Feb 00", "6.00"],
    ["04 Nov 99", "5.50"],
  ]);
  const records = await parseBoeBankRateHistory(html, VERIFIED_AT);
  assert.deepEqual(
    records.map(({ effectiveDate }) => effectiveDate),
    ["2026-11-05", "2000-02-10", "1999-11-04"],
  );
});

test("BoE parses dates on both sides of the century boundary", async () => {
  const html = boeHtmlWithRows([
    ["05 Nov 26", "6.00"],
    ["01 Jan 00", "5.75"],
    ["31 Dec 99", "5.50"],
    ["01 Jan 99", "5.25"],
  ]);
  const records = await parseBoeBankRateHistory(html, VERIFIED_AT);
  assert.deepEqual(
    records.map(({ effectiveDate }) => effectiveDate),
    ["2026-11-05", "2000-01-01", "1999-12-31", "1999-01-01"],
  );
});

test("BoE historical date interpretation is stable across verification dates", async () => {
  const historicalHtml = boeHtmlWithRows([
    ["05 Nov 26", "4.00"],
    ["10 Feb 00", "6.00"],
    ["04 Nov 99", "5.50"],
  ]);
  const earlierVerification = await parseBoeBankRateHistory(
    historicalHtml,
    "2026-12-10T14:00:00.000Z",
  );
  const laterVerification = await parseBoeBankRateHistory(
    historicalHtml,
    VERIFIED_AT,
  );
  assert.deepEqual(
    laterVerification.map(({ effectiveDate }) => effectiveDate),
    earlierVerification.map(({ effectiveDate }) => effectiveDate),
  );
});

test("BoE rejects ambiguous or non-descending date sequences", async () => {
  for (const rows of [
    [["05 Nov 26", "4.00"], ["18 Dec 27", "3.75"]],
    [["05 Nov 26", "4.00"], ["06 Nov 26", "3.75"]],
    [["18 Dec 99", "4.00"], ["05 Nov 98", "3.75"]],
  ]) {
    await assert.rejects(
      parseBoeBankRateHistory(boeHtmlWithRows(rows), VERIFIED_AT),
      /invalid date or rate/,
    );
  }
});

test("official BoE history table parses date-changed rows as effective dates", async () => {
  const records = await parseBoeBankRateHistory(boeHtml, VERIFIED_AT);
  assert.equal(records.length, 2);
  assert.equal(records[0].rateValue, "4.00");
  assert.equal(records[0].effectiveDate, "2026-11-05");
  assert.equal(records[0].publishedDate, null);
  assert.equal(records[0].observationStatus, null);
  assert.equal(records[0].sourceRecordId, "bank-rate:2026-11-05");
  assert.match(records[0].attributionText, /Open Government Licence v3\.0/);
  assert.match(records[0].licenseUrl, /open-government-licence\/version\/3/);
  assert.match(records[0].changeNotice, /formatting normalized/);
});

test("Bank of Canada parser requires the V39079 metadata and retains attribution", async () => {
  const records = await parseBocV39079Observations(bocPayload, VERIFIED_AT);
  assert.equal(records.length, 1);
  assert.equal(records[0].measureCode, "V39079");
  assert.equal(records[0].measureName, "Target for the overnight rate (business daily)");
  assert.equal(records[0].rateValue, "2.75");
  assert.equal(records[0].effectiveDate, "2026-12-10");
  assert.equal(records[0].publishedDate, null);
  assert.match(records[0].attributionText, /available free of charge/);
  assert.equal(records[0].licenseUrl, "https://www.bankofcanada.ca/terms/");

  const missingValue = structuredClone(bocPayload);
  delete missingValue.observations[0].V39079.v;
  assert.throws(
    () => parseBocV39079Observations(missingValue, VERIFIED_AT),
    /has no rate value/,
  );
  const wrongSeries = structuredClone(bocPayload);
  wrongSeries.seriesDetail.V39079.label = "Bank Rate";
  assert.throws(
    () => parseBocV39079Observations(wrongSeries, VERIFIED_AT),
    /metadata does not identify/,
  );
});

test("Bank of Canada fetch validates series metadata before requesting observations", async () => {
  const metadata = JSON.stringify({
    seriesDetails: {
      V39079: {
        name: "V39079",
        label: "Target for the overnight rate (business daily)",
        metadata: { unit: "Percent", frequency: "Business daily" },
      },
    },
  });
  const requested = [];
  const result = await fetchBocV39079({
    now: () => new Date(VERIFIED_AT),
    fetchImpl: async (url) => {
      requested.push(String(url));
      return requested.length === 1
        ? textResponse(metadata)
        : textResponse(JSON.stringify(bocPayload));
    },
  });
  assert.deepEqual(requested, [BOC_SERIES_METADATA_URL, BOC_OBSERVATIONS_URL]);
  assert.equal(result.records[0].measureCode, "V39079");

  let observationRequests = 0;
  await assert.rejects(
    fetchBocV39079({
      fetchImpl: async () => {
        observationRequests += 1;
        return textResponse(JSON.stringify({
          seriesDetails: { V39079: { label: "Bank Rate", metadata: {} } },
        }));
      },
    }),
    /metadata does not identify/,
  );
  assert.equal(observationRequests, 1);
});

test("ECB CSV parser accepts only the verified deposit facility series and exact unit", async () => {
  const records = await parseEcbDepositFacilityCsv(ecbCsv, VERIFIED_AT);
  assert.equal(records.length, 1);
  assert.equal(records[0].measureCode, "FM.B.U2.EUR.4F.KR.DFR.LEV");
  assert.equal(records[0].measureName, "Deposit facility - date of changes (raw data) - Level");
  assert.equal(records[0].sourceUnit, "PCPA");
  assert.equal(records[0].rateValue, "2.5");
  assert.equal(records[0].observationStatus, "A");
  assert.equal(records[0].effectiveDate, "2026-09-16");
  assert.equal(records[0].publishedDate, null);
  assert.match(records[0].attributionText, /European Central Bank/);
  assert.match(records[0].attributionText, /available free of charge/);

  assert.throws(
    () => parseEcbDepositFacilityCsv(ecbCsv.replace(",2.5,A,", ",,A,"), VERIFIED_AT),
    /finite decimal/,
  );
  const wrongSeries = ecbCsv.replace(
    "FM.B.U2.EUR.4F.KR.DFR.LEV",
    "FM.B.U2.EUR.4F.KR.MRR_FR.LEV",
  );
  assert.throws(
    () => parseEcbDepositFacilityCsv(wrongSeries, VERIFIED_AT),
    /not the euro-area deposit facility/,
  );

  for (const status of ["P", "Z", ""]) {
    const changedStatus = ecbCsv.replace(",2.5,A,F,", `,2.5,${status},F,`);
    assert.throws(
      () => parseEcbDepositFacilityCsv(changedStatus, VERIFIED_AT),
      /missing or unaccepted OBS_STATUS/,
    );
  }
  assert.throws(
    () => parseEcbDepositFacilityCsv(ecbCsv.replace("OBS_STATUS,", ""), VERIFIED_AT),
    /missing required series identity or observation columns/,
  );
});

test("normalization rejects invalid values, dates, source URLs, and future verification times", async () => {
  const base = {
    effectiveDate: "2026-11-05",
    publishedDate: null,
    rateValue: "4.00",
    sourceRecordId: "bank-rate:2026-11-05",
    officialSourceUrl: "https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp",
    parserVersion: "boe-bank-rate-v1",
  };
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", { ...base, effectiveDate: "2026-02-30" }, VERIFIED_AT),
    /valid effective date/,
  );
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", { ...base, rateValue: "not-a-rate" }, VERIFIED_AT),
    /finite decimal/,
  );
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", { ...base, rateValue: undefined }, VERIFIED_AT),
    /Rate value must be a decimal string or number/,
  );
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", { ...base, publishedDate: "2027-01-01" }, VERIFIED_AT),
    /later than its verification date/,
  );
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", { ...base, officialSourceUrl: "http://example.test" }, VERIFIED_AT),
    /HTTPS/,
  );
  assert.throws(
    () => normalizeRateObservation("gb.bank-of-england", base, "2027-01-01T00:00:00.000Z"),
    /cannot be future-dated/,
  );
});

test("rate ingestion identifies duplicates and preserves same-date corrections as revisions", async () => {
  const original = (await parseBoeBankRateHistory(boeHtml, VERIFIED_AT))[0];
  const same = { ...original, lastVerifiedAt: "2026-12-12T15:00:00.000Z" };
  const correction = await normalizeRateObservation(
    "gb.bank-of-england",
    {
      effectiveDate: original.effectiveDate,
      publishedDate: null,
      rateValue: "4.01",
      sourceRecordId: original.sourceRecordId,
      officialSourceUrl: original.officialSourceUrl,
      parserVersion: original.parserVersion,
    },
    VERIFIED_AT,
  );
  assert.equal(rateObservationDisposition([original], same), "unchanged");
  assert.equal(rateObservationDisposition([original], correction), "correction");
  const metadataCorrection = {
    ...original,
    sourceRecordId: `${original.sourceRecordId}:corrected`,
  };
  assert.equal(
    rateObservationDisposition([original], metadataCorrection),
    "correction",
  );
  assert.equal(
    rateObservationDisposition(
      [{ ...metadataCorrection, revision: 2 }],
      { ...metadataCorrection, lastVerifiedAt: "2026-12-12T15:00:00.000Z" },
    ),
    "unchanged",
  );
  assert.equal(rateObservationDisposition([
    { ...original, revision: 1 },
    { ...correction, revision: 2 },
  ], original), "correction");
  assert.equal(rateObservationDisposition([original], {
    ...correction,
    effectiveDate: "2026-12-01",
  }), "new");
});

test("Retry-After is bounded and transient source failures are retried", async () => {
  assert.equal(retryAfterMs("5", new Date(VERIFIED_AT)), 5000);
  assert.equal(retryAfterMs("999", new Date(VERIFIED_AT)), 60000);
  const records = await pilotRecords();
  const sources = new Map(RATE_SOURCES.map((source) => [source.id, source]));
  let attempts = 0;
  const delays = [];
  const result = await runCentralBankRatesIngestion({}, {
    adapters: new Map([
      ["gb.bank-of-england", fetchBoeBankRateHistory],
      ["ca.bank-of-canada", successAdapter(records.get("ca.bank-of-canada"), sources.get("ca.bank-of-canada"))],
      ["ea.ecb", successAdapter(records.get("ea.ecb"), sources.get("ea.ecb"))],
    ]),
    persistRateObservations: async () => ({ inserted: 1 }),
    recordRateIngestionFailure: async () => {},
    fetchImpl: async (url) => {
      assert.equal(String(url), BOE_RATE_HISTORY_URL);
      attempts += 1;
      return attempts === 1
        ? textResponse("busy", 503, { "Retry-After": "4" })
        : new Response(boeHtml, { status: 200, headers: { "Content-Type": "text/html" } });
    },
    sleep: async (delay) => delays.push(delay),
    logger: logger(),
    now: () => new Date(VERIFIED_AT),
  });
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [4000]);
  assert.equal(result.status, "succeeded");
});

test("attempt totals include failed persistence retries after a first-attempt fetch", async () => {
  const persistenceAttempts = [];
  const { result, persistedFailures } = await runSingleSource(
    null,
    async (_sourceId, _records, attempt) => {
      persistenceAttempts.push(attempt);
      throw Object.assign(new Error("temporary database failure"), { status: 503 });
    },
    { sleep: async () => {} },
  );
  const sourceResult = result.sources.find(({ sourceId }) => sourceId === RATE_SOURCES[0].id);
  assert.equal(sourceResult.status, "failed");
  assert.equal(sourceResult.fetchAttempts, 1);
  assert.equal(sourceResult.persistenceAttempts, 3);
  assert.equal(sourceResult.attempts, 4);
  assert.deepEqual(persistenceAttempts, [2, 3, 4]);
  assert.equal(persistedFailures[0].attempts, 4);
});

test("attempt totals preserve fetch retries when persistence exhausts", async () => {
  const source = RATE_SOURCES[0];
  const records = (await pilotRecords()).get(source.id);
  const successfulFetch = successAdapter(records, source);
  let fetchAttempts = 0;
  const persistenceAttempts = [];
  const adapter = async () => {
    fetchAttempts += 1;
    if (fetchAttempts === 1) {
      throw Object.assign(new Error("temporary source failure"), { status: 503 });
    }
    return successfulFetch();
  };
  const { result, persistedFailures } = await runSingleSource(
    adapter,
    async (_sourceId, _records, attempt) => {
      persistenceAttempts.push(attempt);
      throw Object.assign(new Error("temporary database failure"), { status: 503 });
    },
    { sleep: async () => {} },
  );
  const sourceResult = result.sources.find(({ sourceId }) => sourceId === source.id);
  assert.equal(sourceResult.fetchAttempts, 2);
  assert.equal(sourceResult.persistenceAttempts, 3);
  assert.equal(sourceResult.attempts, 5);
  assert.deepEqual(persistenceAttempts, [3, 4, 5]);
  assert.equal(persistedFailures[0].attempts, 5);
});

test("successful ingestion records fetch and persistence retries in the total", async () => {
  const source = RATE_SOURCES[0];
  const records = (await pilotRecords()).get(source.id);
  const successfulFetch = successAdapter(records, source);
  let fetchAttempts = 0;
  let persistenceCalls = 0;
  const adapter = async () => {
    fetchAttempts += 1;
    if (fetchAttempts === 1) {
      throw Object.assign(new Error("temporary source failure"), { status: 503 });
    }
    return successfulFetch();
  };
  const { result } = await runSingleSource(
    adapter,
    async () => {
      persistenceCalls += 1;
      if (persistenceCalls === 1) {
        throw Object.assign(new Error("temporary database failure"), { status: 503 });
      }
      return { inserted: records.length };
    },
    { sleep: async () => {} },
  );
  const sourceResult = result.sources.find(({ sourceId }) => sourceId === source.id);
  assert.equal(sourceResult.status, "succeeded");
  assert.equal(sourceResult.fetchAttempts, 2);
  assert.equal(sourceResult.persistenceAttempts, 2);
  assert.equal(sourceResult.attempts, 4);
});

test("fetch retry exhaustion records every fetch attempt and performs no persistence", async () => {
  let fetchAttempts = 0;
  let persistenceCalls = 0;
  const adapter = async () => {
    fetchAttempts += 1;
    throw Object.assign(new Error("source unavailable"), { status: 503 });
  };
  const { result, persistedFailures } = await runSingleSource(
    adapter,
    async () => {
      persistenceCalls += 1;
    },
    { sleep: async () => {} },
  );
  const sourceResult = result.sources.find(({ sourceId }) => sourceId === RATE_SOURCES[0].id);
  assert.equal(sourceResult.attempts, 3);
  assert.equal(sourceResult.fetchAttempts, 3);
  assert.equal(sourceResult.persistenceAttempts, 0);
  assert.equal(fetchAttempts, 3);
  assert.equal(persistenceCalls, 0);
  assert.equal(persistedFailures[0].attempts, 3);
});

test("database errors preserve HTTP status and retry only transient responses", async () => {
  const statuses = [
    [400, false],
    [401, false],
    [403, false],
    [404, false],
    [429, true],
    [500, true],
    [503, true],
  ];
  const savedConsoleError = console.error;
  const logs = [];
  console.error = (...values) => logs.push(values);
  try {
    for (const [status, retryable] of statuses) {
      const fetchImpl = async () => new Response("sensitive database response", {
        status,
        headers: { "Retry-After": "4" },
      });
      const rpcError = await callCalendarRpc(
        DATABASE_ENV,
        "ingest_central_bank_rate_observations",
        {},
        { fetchImpl },
      ).catch((error) => error);
      assert.ok(rpcError instanceof CalendarDatabaseError);
      assert.equal(rpcError.status, status);
      assert.equal(rpcError.retryable, retryable);
      assert.equal(rpcError.retryAfter, "4");

      const selectError = await selectCalendarRows(
        DATABASE_ENV,
        "api_central_bank_rates",
        { select: "*" },
        { fetchImpl },
      ).catch((error) => error);
      assert.equal(selectError.status, status);
      assert.equal(selectError.retryable, retryable);
    }
  } finally {
    console.error = savedConsoleError;
  }
  assert.doesNotMatch(JSON.stringify(logs), /sensitive database response|test-service-role-key/);
});

test("database network failures are retryable and do not expose error details", async () => {
  const savedConsoleError = console.error;
  const logs = [];
  console.error = (...values) => logs.push(values);
  try {
    const error = await callCalendarRpc(
      DATABASE_ENV,
      "ingest_central_bank_rate_observations",
      {},
      {
        fetchImpl: async () => {
          throw new TypeError("network failure containing test-service-role-key");
        },
      },
    ).catch((failure) => failure);
    assert.ok(error instanceof CalendarDatabaseError);
    assert.equal(error.status, 503);
    assert.equal(error.retryable, true);
    assert.doesNotMatch(error.message, /test-service-role-key/);
  } finally {
    console.error = savedConsoleError;
  }
  assert.doesNotMatch(JSON.stringify(logs), /test-service-role-key|network failure containing/);
});

test("database 429, server errors, and network failures retry before persistence succeeds", async () => {
  for (const transientStatus of [429, 500, 503]) {
    const bodies = [];
    const delays = [];
    let requests = 0;
    const { result } = await runRpcIngestion(
      async (_url, init) => {
        requests += 1;
        bodies.push(JSON.parse(init.body));
        if (requests === 1) {
          return new Response("temporary database response", {
            status: transientStatus,
            headers: transientStatus === 429 ? { "Retry-After": "4" } : {},
          });
        }
        return new Response(JSON.stringify({ inserted: 1 }), { status: 200 });
      },
      { sleep: async (delay) => delays.push(delay) },
    );
    const sourceResult = result.sources.find(({ sourceId }) => sourceId === RATE_SOURCES[0].id);
    assert.equal(sourceResult.status, "succeeded");
    assert.equal(sourceResult.attempts, 3);
    assert.equal(sourceResult.fetchAttempts, 1);
    assert.equal(sourceResult.persistenceAttempts, 2);
    assert.deepEqual(bodies.map(({ p_attempt }) => p_attempt), [2, 3]);
    assert.deepEqual(delays, transientStatus === 429 ? [4000] : [1000]);
  }

  let requests = 0;
  const bodies = [];
  const { result } = await runRpcIngestion(
    async (_url, init) => {
      requests += 1;
      if (requests === 1) throw new TypeError("temporary network failure");
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ inserted: 1 }), { status: 200 });
    },
    { sleep: async () => {} },
  );
  const sourceResult = result.sources.find(({ sourceId }) => sourceId === RATE_SOURCES[0].id);
  assert.equal(sourceResult.status, "succeeded");
  assert.equal(sourceResult.attempts, 3);
  assert.deepEqual(bodies.map(({ p_attempt }) => p_attempt), [3]);
});

test("permanent database 4xx responses are not retried", async () => {
  for (const status of [400, 401, 403, 404]) {
    let requests = 0;
    const { result, failures } = await runRpcIngestion(async () => {
      requests += 1;
      return new Response("invalid request details", { status });
    });
    const sourceResult = result.sources.find(({ sourceId }) => sourceId === RATE_SOURCES[0].id);
    assert.equal(requests, 1);
    assert.equal(sourceResult.status, "failed");
    assert.equal(sourceResult.attempts, 2);
    assert.equal(failures[0].attempts, 2);
    assert.equal(failures[0].error.status, status);
  }
});

test("a failed source does not prevent the other pilot sources from persisting", async () => {
  const records = await pilotRecords();
  const sources = new Map(RATE_SOURCES.map((source) => [source.id, source]));
  const succeeded = [];
  const failures = [];
  const result = await runCentralBankRatesIngestion({}, {
    adapters: new Map([
      ["gb.bank-of-england", async () => {
        throw new RateIngestionError("source_unavailable", "BoE unavailable");
      }],
      ["ca.bank-of-canada", successAdapter(records.get("ca.bank-of-canada"), sources.get("ca.bank-of-canada"))],
      ["ea.ecb", successAdapter(records.get("ea.ecb"), sources.get("ea.ecb"))],
    ]),
    persistRateObservations: async (sourceId) => {
      succeeded.push(sourceId);
      return { inserted: 1 };
    },
    recordRateIngestionFailure: async ({ source, error }) => {
      failures.push([source.id, error.code]);
    },
    logger: logger(),
    now: () => new Date(VERIFIED_AT),
  });
  assert.equal(result.status, "partial");
  assert.deepEqual(succeeded.sort(), ["ca.bank-of-canada", "ea.ecb"]);
  assert.deepEqual(failures, [["gb.bank-of-england", "source_unavailable"]]);
});

test("an unconfigured database does not contact official sources", async () => {
  const result = await runCentralBankRatesIngestion({}, {
    fetchImpl: async () => assert.fail("Unconfigured ingestion must not fetch sources"),
    logger: logger(),
  });
  assert.deepEqual(result, {
    status: "skipped",
    reason: "database_not_configured",
    sources: [],
  });
});

test("current-rate selection marks stale data and never promotes future-effective rates", async () => {
  const current = (await parseBoeBankRateHistory(boeHtml, VERIFIED_AT))[0];
  const ecbCurrent = parseEcbDepositFacilityCsv(ecbCsv, VERIFIED_AT)[0];
  const future = await normalizeRateObservation(
    "gb.bank-of-england",
    {
      effectiveDate: "2026-12-13",
      publishedDate: null,
      rateValue: "3.50",
      sourceRecordId: "bank-rate:2026-12-13",
      officialSourceUrl: current.officialSourceUrl,
      parserVersion: current.parserVersion,
    },
    VERIFIED_AT,
  );
  const fresh = getCurrentCentralBankRates(
    [current, future],
    new Date("2026-12-12T16:00:00.000Z"),
  );
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].rateValue, "4.00");
  assert.equal(fresh[0].effectiveDate, "2026-11-05");
  assert.equal(fresh[0].status, "current");

  const stale = getCurrentCentralBankRates(
    [
      { ...current, lastVerifiedAt: "2026-12-08T16:00:00.000Z" },
      { ...ecbCurrent, lastVerifiedAt: "2026-12-08T16:00:00.000Z" },
    ],
    new Date("2026-12-12T16:00:00.000Z"),
  );
  assert.equal(stale.find((record) => record.sourceId === "gb.bank-of-england").status, "stale");
  assert.equal(stale.find((record) => record.sourceId === "ea.ecb").status, "current");
});
