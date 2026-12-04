import assert from "node:assert/strict";
import test from "node:test";
import { handleNetlifyFunction } from "../worker/functions/index.mjs";
import { resetMarketDataCache } from "../worker/functions/market-data.mjs";

const API_PATHS = [
  "/.netlify/functions/economic-calendar",
  "/.netlify/functions/market-data",
  "/.netlify/functions/cpi-data",
  "/.netlify/functions/gdp-data",
  "/.netlify/functions/pce-data",
  "/.netlify/functions/economy-data",
];

function request(path, method = "GET", body) {
  return new Request("https://economiclab.test" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function timeoutFetch() {
  return (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    });
}

function blsPayload(seriesIds, year = String(new Date().getUTCFullYear())) {
  return {
    status: "REQUEST_SUCCEEDED",
    Results: {
      series: seriesIds.map((seriesID) => ({
        seriesID,
        data: [
          { year, period: "M10", periodName: "October", value: "310.2" },
          { year, period: "M09", periodName: "September", value: "309.8" },
        ],
      })),
    },
  };
}

test("all six Netlify-compatible endpoint paths dispatch to a Worker handler", async () => {
  resetMarketDataCache();
  const methods = ["POST", "GET", "GET", "DELETE", "DELETE", "DELETE"];
  const expectedStatuses = [405, 500, 405, 405, 405, 405];
  for (let index = 0; index < API_PATHS.length; index += 1) {
    const response = await handleNetlifyFunction(
      request(API_PATHS[index], methods[index]),
      {},
      { fetchImpl: async () => assert.fail("Unexpected upstream request") },
    );
    assert.ok(response instanceof Response, API_PATHS[index]);
    assert.equal(response.status, expectedStatuses[index], API_PATHS[index]);
  }
});

test("economic-calendar returns the existing schema with partial official-source results", async () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  const future = "2026-12-10T13:30:00Z";
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes("bea.gov")) {
      return jsonResponse({
        "Gross Domestic Product": { release_dates: [future] },
      });
    }
    if (url.includes("type-upcoming")) {
      return new Response(
        "<rss><channel><item><title>GDP monthly estimate</title><link>https://www.ons.gov.uk/releases/gdp</link><pubDate>Fri, 11 Dec 2026 07:00:00 +0000</pubDate></item></channel></rss>",
      );
    }
    return new Response("invalid feed", { status: 503 });
  };
  const response = await handleNetlifyFunction(
    request(API_PATHS[0]),
    {},
    { fetchImpl, now: () => now },
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=900, stale-while-revalidate=3600");
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.dataStatus, "partial");
  assert.equal(payload.events.length, 2);
  assert.equal(payload.events[0].actual, null);
  assert.equal(payload.events[0].forecast, null);
  assert.equal(payload.events[0].revisedPrevious, null);
  assert.equal(payload.sources[0].status, "available");
  assert.equal(payload.sources[1].status, "available");
  assert.match(payload.sources[1].message, /unavailable/);
});

test("economic-calendar reports total upstream failure instead of fabricated events", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[0]),
    {},
    { fetchImpl: async () => new Response("unavailable", { status: 503 }) },
  );
  const payload = await response.json();

  assert.equal(response.status, 503);
  assert.equal(payload.dataStatus, "unavailable");
  assert.deepEqual(payload.events, []);
  assert.ok(payload.sources.every((source) => source.status === "unavailable"));
});

test("economic-calendar times out its upstream requests", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[0]),
    {},
    { fetchImpl: timeoutFetch(), timeoutMs: 1 },
  );
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.dataStatus, "unavailable");
});

test("market-data requires a Worker secret and never exposes it in the response", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbol=EURUSD"),
    {},
    { fetchImpl: async () => assert.fail("Unexpected upstream request") },
  );
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.match(payload.error, /TWELVEDATA_API_KEY/);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});

test("market-data normalizes quotes and caches bulk responses", async () => {
  resetMarketDataCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({
      symbol: "EUR/USD",
      price: "1.09",
      previous_close: "1.08",
      datetime: "2026-12-04 10:00:00",
      status: "OPEN",
    });
  };
  const env = { TWELVEDATA_API_KEY: "test-key" };
  const first = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbols=EURUSD"),
    env,
    { fetchImpl },
  );
  const firstPayload = await first.json();
  const second = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbols=EURUSD"),
    env,
    { fetchImpl },
  );
  const secondPayload = await second.json();

  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Cache-Control"), "public, max-age=20, s-maxage=60, stale-while-revalidate=30");
  assert.equal(first.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(firstPayload[0].price, 1.09);
  assert.equal(firstPayload[0].previousClose, 1.08);
  assert.equal(firstPayload[0].change, 0.010000000000000009);
  assert.equal(firstPayload[0].symbol, "EUR/USD");
  assert.equal(firstPayload[0].dataStatus, "available");
  assert.deepEqual(secondPayload, firstPayload);
  assert.equal(calls, 1);
});

test("market-data direct Forex requests use price fallback after an empty quote", async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    calls.push(String(input));
    if (String(input).includes("/quote?")) return jsonResponse({ symbol: "EUR/USD" });
    if (String(input).includes("/price?")) return jsonResponse({ price: "1.08" });
    return jsonResponse({ rate: "1.07" });
  };
  const response = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbol=EUR%2FUSD"),
    { TWELVEDATA_API_KEY: "test-key" },
    { fetchImpl },
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload[0].id, "EURUSD");
  assert.equal(payload[0].price, 1.08);
  assert.equal(calls.length, 2);
});

test("market-data returns an explicit provider failure on timeout", async () => {
  resetMarketDataCache();
  const response = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbols=EURUSD"),
    { TWELVEDATA_API_KEY: "test-key" },
    { fetchImpl: timeoutFetch(), timeoutMs: 1 },
  );
  const payload = await response.json();
  assert.equal(response.status, 502);
  assert.match(payload.error, /no usable quotes/);
});

test("market-data marks unavailable partial quotes without converting them to zero", async () => {
  resetMarketDataCache();
  const response = await handleNetlifyFunction(
    request(API_PATHS[1] + "?symbols=EURUSD,GBPUSD"),
    { TWELVEDATA_API_KEY: "test-key" },
    {
      fetchImpl: async (input) =>
        String(input).includes("EUR%2FUSD")
          ? jsonResponse({ symbol: "EUR/USD", price: "1.1" })
          : new Response("provider unavailable", { status: 503 }),
    },
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload[0].price, 1.1);
  assert.equal(payload[0].dataStatus, "available");
  assert.equal(payload[1].price, null);
  assert.equal(payload[1].dataStatus, "unavailable");
});

test("cpi-data preserves the BLS JSON body and CORS headers", async () => {
  const response = await handleNetlifyFunction(
    request(
      API_PATHS[2],
      "POST",
      { seriesid: ["CUUR0000SA0"], startyear: "2025", endyear: "2026" },
    ),
    {},
    {
      fetchImpl: async (_input, init) => {
        assert.deepEqual(JSON.parse(init.body), {
          seriesid: ["CUUR0000SA0"],
          startyear: "2025",
          endyear: "2026",
        });
        return jsonResponse(blsPayload(["CUUR0000SA0"]));
      },
    },
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.status, "REQUEST_SUCCEEDED");
  assert.equal(payload.Results.series[0].seriesID, "CUUR0000SA0");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=900, stale-while-revalidate=3600");
});

test("cpi-data uses the optional BLS registration-key secret without exposing it", async () => {
  const registrationKey = "test-registration-key";
  const response = await handleNetlifyFunction(
    request(
      API_PATHS[2],
      "POST",
      { seriesid: ["CUUR0000SA0"], startyear: "2025", endyear: "2026" },
    ),
    { BLS_REGISTRATION_KEY: registrationKey },
    {
      fetchImpl: async (_input, init) => {
        assert.deepEqual(JSON.parse(init.body), {
          seriesid: ["CUUR0000SA0"],
          startyear: "2025",
          endyear: "2026",
          registrationkey: registrationKey,
        });
        return jsonResponse(blsPayload(["CUUR0000SA0"]));
      },
    },
  );
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.equal(text.includes(registrationKey), false);
});

test("cpi-data rejects invalid requests, provider errors, malformed JSON, and timeouts", async () => {
  const invalidJson = await handleNetlifyFunction(
    new Request("https://economiclab.test" + API_PATHS[2], {
      method: "POST",
      body: "{",
    }),
    {},
  );
  assert.equal(invalidJson.status, 400);

  const invalidSeries = await handleNetlifyFunction(
    request(API_PATHS[2], "POST", { seriesid: ["bad-id"] }),
    {},
  );
  assert.equal(invalidSeries.status, 400);

  const providerError = await handleNetlifyFunction(
    request(API_PATHS[2], "POST", { seriesid: ["CUUR0000SA0"] }),
    {},
    { fetchImpl: async () => new Response("down", { status: 503 }) },
  );
  assert.equal(providerError.status, 502);

  const malformedJson = await handleNetlifyFunction(
    request(API_PATHS[2], "POST", { seriesid: ["CUUR0000SA0"] }),
    {},
    { fetchImpl: async () => new Response("{") },
  );
  assert.equal(malformedJson.status, 502);

  const timedOut = await handleNetlifyFunction(
    request(API_PATHS[2], "POST", { seriesid: ["CUUR0000SA0"] }),
    {},
    { fetchImpl: timeoutFetch(), timeoutMs: 1 },
  );
  assert.equal(timedOut.status, 502);
});

test("gdp-data returns FRED CSV series in the legacy schema", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[3], "POST", { seriesid: ["GDPC1"] }),
    {},
    {
      fetchImpl: async (input) => {
        assert.match(String(input), /id=GDPC1$/);
        return new Response(
          "observation_date,GDPC1\n2026-01-01,100\n2026-04-01,101\n",
        );
      },
    },
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.status, "REQUEST_SUCCEEDED");
  assert.deepEqual(payload.series, [
    {
      id: "GDPC1",
      data: [
        { date: "2026-01-01", value: 100 },
        { date: "2026-04-01", value: 101 },
      ],
    },
  ]);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(response.headers.get("Cache-Control"), null);
});

test("gdp-data handles BEA release schedule and provider failures", async () => {
  const scheduleResponse = await handleNetlifyFunction(
    request(API_PATHS[3], "POST", { action: "release-schedule" }),
    {},
    {
      now: () => Date.parse("2026-12-04T00:00:00Z"),
      fetchImpl: async () =>
        new Response(
          "<rss><item><title>GDP Advance Estimate Q4 2026</title><pubDate>Fri, 25 Dec 2026 13:30:00 GMT</pubDate></item></rss>",
        ),
    },
  );
  const schedule = await scheduleResponse.json();
  assert.equal(scheduleResponse.status, 200);
  assert.equal(schedule.status, "REQUEST_SUCCEEDED");
  assert.equal(schedule.schedule[0].source, "BEA");

  const failed = await handleNetlifyFunction(
    request(API_PATHS[3], "POST", { seriesid: ["GDPC1"] }),
    {},
    { fetchImpl: async () => new Response("down", { status: 503 }) },
  );
  const failurePayload = await failed.json();
  assert.equal(failed.status, 502);
  assert.equal(failurePayload.status, "REQUEST_FAILED");
  assert.match(failurePayload.error, /FRED request failed/);

  const timedOut = await handleNetlifyFunction(
    request(API_PATHS[3], "POST", { seriesid: ["GDPC1"] }),
    {},
    { fetchImpl: timeoutFetch(), timeoutMs: 1 },
  );
  assert.equal(timedOut.status, 502);
});

test("pce-data returns FRED observations and empty datasets without inventing values", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[4], "POST", { seriesid: ["PCEPI"] }),
    {},
    { fetchImpl: async () => new Response("observation_date,PCEPI\n") },
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.status, "REQUEST_SUCCEEDED");
  assert.deepEqual(payload.series, [{ id: "PCEPI", data: [] }]);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");

  const malformedCsv = await handleNetlifyFunction(
    request(API_PATHS[4], "POST", { seriesid: ["PCEPI"] }),
    {},
    { fetchImpl: async () => new Response("unexpected,header\nbroken") },
  );
  const malformedPayload = await malformedCsv.json();
  assert.equal(malformedCsv.status, 502);
  assert.equal(malformedPayload.status, "REQUEST_FAILED");
  assert.match(malformedPayload.error, /malformed CSV/);

  const timedOut = await handleNetlifyFunction(
    request(API_PATHS[4], "POST", { seriesid: ["PCEPI"] }),
    {},
    { fetchImpl: timeoutFetch(), timeoutMs: 1 },
  );
  assert.equal(timedOut.status, 502);
});

test("economy-data aggregates live GDP and CPI and labels static reference content", async () => {
  const currentYear = new Date().getUTCFullYear();
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("fredgraph.csv")) {
      const seriesId = new URL(url).searchParams.get("id");
      return new Response(
        `observation_date,${seriesId}\n${currentYear - 1}-10-01,100\n${currentYear}-01-01,101\n`,
      );
    }
    if (url.includes("publicAPI/v2/timeseries/data")) {
      const body = JSON.parse(init.body);
      return jsonResponse(blsPayload(body.seriesid, String(currentYear)));
    }
    return new Response("unexpected upstream", { status: 500 });
  };
  const response = await handleNetlifyFunction(
    request(API_PATHS[5]),
    {},
    { fetchImpl },
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.data.gdp.latest.source, "BEA / FRED");
  assert.equal(payload.data.cpi.headline.latest.value, 309.8);
  assert.equal(payload.dataStatus.gdp, "available");
  assert.equal(payload.dataStatus.cpiHeadline, "available");
  assert.equal(payload.dataStatus.rates, "static-reference");
  assert.equal(payload.dataStatus.content, "static-editorial");
  assert.equal(payload.content.centralBanks.length, 5);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});

test("economy-data keeps unavailable live indicators null and reports source status", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[5]),
    {},
    { fetchImpl: async () => new Response("upstream unavailable", { status: 503 }) },
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.data.gdp.latest, null);
  assert.equal(payload.data.cpi.headline.latest, null);
  assert.equal(payload.dataStatus.gdp, "unavailable");
  assert.equal(payload.dataStatus.cpiHeadline, "unavailable");
  assert.equal(payload.dataStatus.rates, "static-reference");
});

test("economy-data rejects unsupported methods", async () => {
  const response = await handleNetlifyFunction(
    request(API_PATHS[5], "DELETE"),
    {},
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "GET, POST");
});
