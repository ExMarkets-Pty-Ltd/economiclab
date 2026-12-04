import { fetchFredSeries } from "./series-data.mjs";
import {
  fetchWithTimeout,
  getFetchImplementation,
  jsonResponse,
  readJsonBody,
} from "./shared.mjs";

const BEA_RSS_URL = "https://apps.bea.gov/rss/rss.xml";
const FETCH_TIMEOUT_MS = 10000;

function responseHeaders() {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  };
}

function titleToRelease(item) {
  const text = String(item.title || "");
  if (!/(GDP|Gross Domestic Product)/i.test(text)) return null;
  const title = text.replace(/<[^>]+>/g, "").trim();
  const date = item.pubDate ? new Date(item.pubDate) : null;
  const time = date
    ? date.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/New_York",
      })
    : "8:30 AM";
  const quarter = title.match(/(Q[1-4]\s*\d{4})/i)?.[1] || "Current quarter";
  const type = /second estimate|third estimate|advance estimate/i.test(title)
    ? title.match(/(Advance Estimate|Second Estimate|Third Estimate)/i)?.[1] ||
      "GDP"
    : "GDP";
  return {
    type,
    quarter,
    date: date
      ? date.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Data currently unavailable",
    time,
    dateTime: date ? date.toISOString() : null,
    source: "BEA",
  };
}

async function fetchBeaSchedule(fetchImpl, timeoutMs, now) {
  const response = await fetchWithTimeout(
    fetchImpl,
    BEA_RSS_URL,
    { headers: { Accept: "application/rss+xml, application/xml, text/xml" } },
    timeoutMs,
  );
  if (!response.ok) throw new Error("BEA RSS schedule request failed");
  const xml = await response.text();
  const entries = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
  const versions = entries
    .map((entry) => {
      const block = entry[1];
      const title = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "";
      const pubDate =
        (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || "";
      return { title: title.replace(/<[^>]+>/g, "").trim(), pubDate };
    })
    .map((item) => ({ ...item, release: titleToRelease(item) }))
    .filter((item) => item.release);
  const future = versions.filter(
    (item) => item.pubDate && new Date(item.pubDate).getTime() > now,
  );

  if (future.length) {
    return future
      .sort(
        (a, b) =>
          new Date(a.pubDate).getTime() - new Date(b.pubDate).getTime(),
      )
      .slice(0, 8)
      .map((item) => item.release);
  }
  return versions.slice(0, 8).map((item) => item.release).filter(Boolean);
}

export async function handleFredData(
  request,
  {
    endpointName,
    defaultSeries,
    scheduleAction = false,
  },
  dependencies = {},
) {
  if (request.method !== "POST" && request.method !== "GET") {
    return jsonResponse(
      405,
      { error: `Use POST or GET for ${endpointName} series requests.` },
      { Allow: "POST, GET" },
    );
  }

  try {
    const body = await readJsonBody(request);
    const fetchImpl = getFetchImplementation(dependencies);
    const timeoutMs = dependencies.timeoutMs ?? FETCH_TIMEOUT_MS;
    if (scheduleAction && body.action === "release-schedule") {
      const now = dependencies.now ? dependencies.now() : Date.now();
      const schedule = await fetchBeaSchedule(fetchImpl, timeoutMs, now);
      return jsonResponse(
        200,
        { status: "REQUEST_SUCCEEDED", schedule },
        responseHeaders(),
      );
    }

    const seriesIds =
      Array.isArray(body.seriesid) && body.seriesid.length
        ? body.seriesid
        : defaultSeries;
    const results = await Promise.all(
      seriesIds.map((seriesId) =>
        fetchFredSeries(seriesId, fetchImpl, timeoutMs),
      ),
    );
    return jsonResponse(
      200,
      { status: "REQUEST_SUCCEEDED", series: results },
      responseHeaders(),
    );
  } catch (error) {
    return jsonResponse(
      502,
      {
        status: "REQUEST_FAILED",
        error: error.message || `${endpointName} data could not be retrieved.`,
      },
      responseHeaders(),
    );
  }
}
