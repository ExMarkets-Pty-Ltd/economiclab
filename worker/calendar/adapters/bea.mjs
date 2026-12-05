import { fetchWithTimeout, getFetchImplementation } from "../../functions/shared.mjs";
import { normalizeScheduleRecord } from "../normalize.mjs";

export const BEA_RELEASES_URL = "https://apps.bea.gov/API/signup/release_dates.json";
export const BEA_DATASET_ID = "us.bea.release_schedule";
const MAX_RESPONSE_BODY_BYTES = 5 * 1024 * 1024;

async function readBoundedResponse(response) {
  const contentLength = response.headers.get("content-length");
  if (/^\d+$/.test(contentLength ?? "") && Number(contentLength) > MAX_RESPONSE_BODY_BYTES) {
    throw new Error("BEA release schedule response body exceeds the allowed size.");
  }
  if (!response.body) {
    throw new Error("BEA release schedule response has no body.");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BODY_BYTES) {
        await reader.cancel();
        throw new Error("BEA release schedule response body exceeds the allowed size.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function precisionFor(dateTime) {
  if (!dateTime || !dateTime.includes("T")) return "date";
  if (/T\d{2}:\d{2}:\d{2}/.test(dateTime)) return "second";
  if (/T\d{2}:\d{2}/.test(dateTime)) return "minute";
  return "hour";
}

export function parseBeaSchedule(payload, retrievedAt = new Date().toISOString()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("BEA release schedule must be a JSON object.");
  }

  const grouped = [];
  for (const [name, entry] of Object.entries(payload)) {
    if (!entry || !Array.isArray(entry.release_dates)) continue;
    for (const value of entry.release_dates) {
      if (typeof value !== "string") {
        throw new TypeError("BEA release schedule contains a non-string date.");
      }
      const datePart = value.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        throw new TypeError("BEA release schedule contains an invalid date.");
      }
      const hasExplicitZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
      const timestamp = hasExplicitZone ? Date.parse(value) : NaN;
      if (hasExplicitZone && !Number.isFinite(timestamp)) {
        throw new TypeError("BEA release schedule contains an invalid timestamp.");
      }
      if (
        value.includes("T") &&
        !/^\d{4}-\d{2}-\d{2}T\d{2}(?::\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:\d{2})?$/i.test(value)
      ) {
        throw new TypeError("BEA release schedule contains an invalid local time.");
      }
      grouped.push({ name, value, datePart });
    }
  }

  grouped.sort((left, right) =>
    left.name.localeCompare(right.name) || left.value.localeCompare(right.value),
  );
  const occurrenceByNameAndYear = new Map();
  const records = [];
  for (const { name, value, datePart } of grouped) {
    const year = datePart.slice(0, 4);
    const occurrenceKey = `${slug(name)}:${year}`;
    const occurrence = (occurrenceByNameAndYear.get(occurrenceKey) ?? 0) + 1;
    occurrenceByNameAndYear.set(occurrenceKey, occurrence);
    const sourceEventId = `bea:${occurrenceKey}:${occurrence}`;
    const hasExplicitZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
    const timestamp = hasExplicitZone ? Date.parse(value) : NaN;
    const sourceUtcOffset = value.match(/[+-]\d{2}:\d{2}$/)?.[0] ?? null;
    const record = normalizeScheduleRecord({
        sourceId: "us.bea",
        datasetId: BEA_DATASET_ID,
        sourceEventId,
        countryCode: "US",
        currency: "USD",
        name,
        category: "other",
        impact: "unknown",
        scheduledDate: Number.isFinite(timestamp)
          ? new Date(timestamp).toISOString().slice(0, 10)
          : datePart,
        scheduledAtUtc: Number.isFinite(timestamp)
          ? new Date(timestamp).toISOString()
          : null,
        sourceScheduledDate: datePart,
        sourceLocalTime: value.includes("T") ? value.slice(value.indexOf("T") + 1).replace(/(?:Z|[+-]\d{2}:\d{2})$/i, "") : null,
        sourceTimezone: null,
        sourceUtcOffset,
        timePrecision: precisionFor(value),
        eventStatus: "scheduled",
        sourcePublishedAt: null,
        officialSourceUrl: "https://www.bea.gov/news/schedule",
        sourceRawRecord: { name, releaseDate: value },
    }, retrievedAt);
    records.push(record);
  }
  return records;
}

export async function fetchBeaSchedule(dependencies = {}) {
  const fetchImpl = getFetchImplementation(dependencies);
  const response = await fetchWithTimeout(
    fetchImpl,
    BEA_RELEASES_URL,
    { headers: { Accept: "application/json" } },
    dependencies.timeoutMs ?? 8000,
  );
  if (!response.ok) {
    throw new Error(`BEA release schedule request returned HTTP ${response.status}.`);
  }
  const bodyBytes = await readBoundedResponse(response);
  if (!bodyBytes.length) {
    throw new Error("BEA release schedule response body has an invalid size.");
  }
  const body = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new TypeError("BEA release schedule response was not valid JSON.");
  }
  const retrievedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const records = parseBeaSchedule(
    payload,
    retrievedAt,
  );
  if (!records.length) {
    throw new Error("BEA release schedule contained no usable schedule records.");
  }
  const digest = await crypto.subtle.digest("SHA-256", bodyBytes);
  const bodySha256 = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  let binaryBody = "";
  for (let offset = 0; offset < bodyBytes.length; offset += 0x8000) {
    binaryBody += String.fromCharCode(...bodyBytes.subarray(offset, offset + 0x8000));
  }
  return {
    records,
    evidence: {
      origin: "live",
      endpointUrl: BEA_RELEASES_URL,
      httpStatus: response.status,
      receivedAt: retrievedAt,
      bodySha256,
      responseBodyBase64: btoa(binaryBody),
      recordCount: records.length,
      adapterVersion: "bea-release-schedule-v1",
    },
  };
}
