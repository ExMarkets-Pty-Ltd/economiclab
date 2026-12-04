import { fetchWithTimeout, getFetchImplementation, jsonResponse } from "./shared.mjs";

const BEA_RELEASES_URL =
  "https://apps.bea.gov/API/signup/release_dates.json";
const ONS_UPCOMING_URL =
  "https://www.ons.gov.uk/releasecalendar?rss&highlight=true&limit=100&page=1&release-type=type-upcoming&sort=date-newest";
const ONS_PUBLISHED_URL =
  "https://www.ons.gov.uk/releasecalendar?rss&highlight=true&limit=100&page=1&release-type=type-published&sort=date-newest";
const CACHE_CONTROL = "public, max-age=900, stale-while-revalidate=3600";
const FETCH_TIMEOUT_MS = 8000;
const MACRO_RELEASE =
  /\b(GDP|gross domestic product|inflation|consumer price|CPI|producer price|employment|unemployment|labou?r market|earnings|wages|trade|retail sales|industrial production|construction output|business output|monthly output|personal income and outlays|PCE|corporate profits|current account|public sector finances|interest rate|bank rate)\b/i;
const MAX_PAST_DAYS = 90;
const MAX_FUTURE_DAYS = 370;

function categoryFor(name) {
  if (/GDP|gross domestic product|output|production|growth/i.test(name)) {
    return "Growth";
  }
  if (/inflation|consumer price|producer price|CPI|PCE|personal income and outlays/i.test(name)) {
    return "Inflation";
  }
  if (/employment|unemployment|labou?r market|earnings|wages|payroll/i.test(name)) {
    return "Employment";
  }
  if (/interest rate|bank rate|monetary|central bank/i.test(name)) {
    return "Central Bank";
  }
  if (/trade|export|import|current account/i.test(name)) return "Trade";
  if (/retail|consumer|household/i.test(name)) return "Consumer";
  if (/housing|house price|construction/i.test(name)) return "Housing";
  if (/survey|business confidence|business activity/i.test(name)) {
    return "Business surveys";
  }
  return "Miscellaneous";
}

function impactFor(name) {
  if (
    /GDP|gross domestic product|inflation|consumer price|CPI|PCE|employment|unemployment|interest rate|bank rate/i.test(
      name,
    )
  ) {
    return "high";
  }
  if (
    /trade|retail sales|industrial production|earnings|wages|personal income and outlays/i.test(
      name,
    )
  ) {
    return "medium";
  }
  return "low";
}

function toEvent({
  id,
  name,
  scheduledAt,
  country,
  currency,
  source,
  sourceUrl,
  description,
  status,
  sourceOffset,
}) {
  const timestamp = Date.parse(scheduledAt);
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp).toISOString();
  return {
    id,
    name,
    country,
    currency,
    category: categoryFor(name),
    impact: impactFor(name),
    scheduledAt: date,
    timezone: "UTC",
    sourceTimeZone: "UTC",
    sourceOffset: sourceOffset || "+00:00",
    allDay: false,
    status,
    description: description || "",
    actual: null,
    forecast: null,
    previous: null,
    revisedPrevious: null,
    unit: null,
    officialSource: { name: source, url: sourceUrl },
    forecastSource: null,
    lastUpdated: new Date().toISOString(),
    publishedAt: status === "published" ? date : null,
    dataFreshness: "official-schedule",
    history: [],
  };
}

function inCalendarWindow(event, now) {
  const timestamp = Date.parse(event.scheduledAt);
  const day = 24 * 60 * 60 * 1000;
  return (
    timestamp >= now - MAX_PAST_DAYS * day &&
    timestamp <= now + MAX_FUTURE_DAYS * day
  );
}

export function parseBeaReleases(payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("BEA release schedule has an invalid JSON shape.");
  }

  const events = [];
  const seen = new Set();
  Object.entries(payload).forEach(([name, entry]) => {
    if (!MACRO_RELEASE.test(name) || !entry || !Array.isArray(entry.release_dates)) {
      return;
    }
    entry.release_dates.forEach((scheduledAt) => {
      const event = toEvent({
        id:
          "bea:" +
          name.toLowerCase().replace(/[^a-z0-9]+/g, "-") +
          ":" +
          String(scheduledAt),
        name,
        scheduledAt,
        country: "United States",
        currency: "USD",
        source: "U.S. Bureau of Economic Analysis",
        sourceUrl: "https://www.bea.gov/news/schedule",
        sourceOffset: String(scheduledAt).match(/[+-]\d{2}:\d{2}$/)?.[0],
        status: Date.parse(scheduledAt) <= now ? "scheduled-date-passed" : "scheduled",
      });
      if (event && inCalendarWindow(event, now) && !seen.has(event.id)) {
        seen.add(event.id);
        events.push(event);
      }
    });
  });
  return events;
}

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function tagText(block, tag) {
  const match = block.match(
    new RegExp(
      "<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tag + ">",
      "i",
    ),
  );
  return match ? decodeXml(match[1].replace(/<[^>]*>/g, "").trim()) : "";
}

export function parseOnsFeed(xml, status, now = Date.now()) {
  if (typeof xml !== "string" || !/<rss\b/i.test(xml)) {
    throw new Error("ONS release calendar feed is not valid RSS.");
  }

  const events = [];
  const items = xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi);
  for (const match of items) {
    const block = match[1];
    const name = tagText(block, "title");
    const description = tagText(block, "description");
    const sourceUrl = tagText(block, "link");
    const date = tagText(block, "pubDate");
    const timestamp = Date.parse(date);
    if (!name || !MACRO_RELEASE.test(name + " " + description) || !Number.isFinite(timestamp)) {
      continue;
    }

    let url;
    try {
      url = new URL(sourceUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.hostname !== "www.ons.gov.uk") {
      continue;
    }

    const event = toEvent({
      id: "ons:" + (tagText(block, "guid") || url.pathname),
      name,
      description,
      scheduledAt: new Date(timestamp).toISOString(),
      country: "United Kingdom",
      currency: "GBP",
      source: "UK Office for National Statistics",
      sourceUrl: url.href,
      sourceOffset: date.match(/[+-]\d{4}$/)?.[0],
      status,
    });
    if (event && inCalendarWindow(event, now)) events.push(event);
  }
  return events;
}

async function fetchJson(url, fetchImpl, timeoutMs) {
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { headers: { Accept: "application/json" } },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(
      "Official schedule request returned HTTP " + response.status + ".",
    );
  }
  return response.json();
}

async function fetchText(url, fetchImpl, timeoutMs) {
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { headers: { Accept: "application/rss+xml, application/xml, text/xml" } },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(
      "Official schedule request returned HTTP " + response.status + ".",
    );
  }
  return response.text();
}

async function loadOnsEvents(now, fetchImpl, timeoutMs) {
  const feeds = [
    { type: "scheduled", url: ONS_UPCOMING_URL, name: "ONS upcoming releases" },
    { type: "published", url: ONS_PUBLISHED_URL, name: "ONS recent releases" },
  ];
  const results = await Promise.allSettled(
    feeds.map((feed) =>
      fetchText(feed.url, fetchImpl, timeoutMs).then((xml) =>
        parseOnsFeed(xml, feed.type, now),
      ),
    ),
  );
  const events = [];
  const feedStatus = results.map((result, index) => {
    const feed = feeds[index];
    if (result.status === "fulfilled") {
      events.push(...result.value);
      return {
        name: feed.name,
        status: "available",
        eventCount: result.value.length,
      };
    }
    console.error(feed.name + " schedule failed", result.reason);
    return {
      name: feed.name,
      status: "unavailable",
      message: "This source did not return a usable schedule.",
    };
  });
  return { events, feeds: feedStatus };
}

export async function handleEconomicCalendar(
  request,
  _env = {},
  dependencies = {},
) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": CACHE_CONTROL,
  };
  if (request.method !== "GET") {
    return jsonResponse(
      405,
      { error: "Use GET to request official calendar schedules." },
      headers,
    );
  }

  const fetchImpl = getFetchImplementation(dependencies);
  const timeoutMs = dependencies.timeoutMs ?? FETCH_TIMEOUT_MS;
  const now = dependencies.now ? dependencies.now() : Date.now();
  const settled = await Promise.allSettled([
    fetchJson(BEA_RELEASES_URL, fetchImpl, timeoutMs).then((payload) =>
      parseBeaReleases(payload, now),
    ),
    loadOnsEvents(now, fetchImpl, timeoutMs),
  ]);
  const eventsById = new Map();
  const sources = [
    {
      id: "bea",
      name: "U.S. Bureau of Economic Analysis",
      url: "https://www.bea.gov/news/schedule",
      status: "unavailable",
      eventCount: 0,
    },
    {
      id: "ons",
      name: "UK Office for National Statistics",
      url: "https://www.ons.gov.uk/releasecalendar",
      status: "unavailable",
      eventCount: 0,
    },
  ];

  settled.forEach((result, index) => {
    const source = sources[index];
    if (result.status === "fulfilled") {
      const events = index === 1 ? result.value.events : result.value;
      source.status =
        index === 1
          ? result.value.feeds.some((feed) => feed.status === "available")
            ? "available"
            : "unavailable"
          : "available";
      source.eventCount = events.length;
      if (index === 1) {
        source.feeds = result.value.feeds;
        if (result.value.feeds.some((feed) => feed.status === "unavailable")) {
          source.message =
            "One or more release-calendar feeds are unavailable.";
        }
      }
      events.forEach((event) => {
        if (
          event &&
          (!eventsById.has(event.id) || event.status === "published")
        ) {
          eventsById.set(event.id, event);
        }
      });
      return;
    }
    console.error(source.name + " calendar schedule failed", result.reason);
    source.message =
      "This source did not return a usable schedule. Try again later or visit the official source.";
  });

  const events = Array.from(eventsById.values()).sort(
    (left, right) =>
      Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt),
  );
  const hasData = sources.some((source) => source.status === "available");
  return jsonResponse(
    hasData ? 200 : 503,
    {
      schemaVersion: 1,
      loadedAt: new Date(now).toISOString(),
      dataStatus: hasData ? "partial" : "unavailable",
      events,
      sources,
      coverage: {
        officialSchedules: true,
        consensusForecasts: false,
        actualAndPreviousValues: false,
        historicalObservations: false,
        alerts: false,
      },
    },
    headers,
  );
}
