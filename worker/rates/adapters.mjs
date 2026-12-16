import { fetchWithTimeout, getFetchImplementation } from "../functions/shared.mjs";
import { RateIngestionError } from "./errors.mjs";
import { normalizeRateObservation } from "./normalize.mjs";
import { RATE_SOURCE_BY_ID } from "./sources.mjs";

export const BOE_RATE_HISTORY_URL =
  "https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp";
export const BOC_SERIES_METADATA_URL =
  "https://www.bankofcanada.ca/valet/series/V39079?format=json";
export const BOC_OBSERVATIONS_URL =
  "https://www.bankofcanada.ca/valet/observations/V39079/json?start_date=1900-01-01";
export const ECB_DEPOSIT_FACILITY_URL =
  "https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?format=csvdata";

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
// The official DD MMM YY table currently starts in 2026; never roll this anchor with the verification clock.
const BOE_TWO_DIGIT_YEAR_ANCHOR = 2026;
const MONTHS = new Map([
  ["Jan", "01"], ["Feb", "02"], ["Mar", "03"], ["Apr", "04"],
  ["May", "05"], ["Jun", "06"], ["Jul", "07"], ["Aug", "08"],
  ["Sep", "09"], ["Oct", "10"], ["Nov", "11"], ["Dec", "12"],
]);

async function readBoundedText(response) {
  const contentLength = response.headers.get("content-length");
  if (
    /^\d+$/.test(contentLength ?? "") &&
    Number(contentLength) > MAX_RESPONSE_BYTES
  ) {
    throw new RateIngestionError(
      "response_too_large",
      "Official source response exceeds the allowed size.",
    );
  }
  if (!response.body) {
    throw new RateIngestionError(
      "response_body_missing",
      "Official source response has no body.",
    );
  }
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new RateIngestionError(
          "response_too_large",
          "Official source response exceeds the allowed size.",
        );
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
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RateIngestionError(
      "response_encoding_invalid",
      "Official source response is not valid UTF-8.",
    );
  }
}

function retryAfterValue(response) {
  const value = response.headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return value;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

async function requestText(url, dependencies, accept) {
  const fetchImpl = getFetchImplementation(dependencies);
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { headers: { Accept: accept } },
    dependencies.timeoutMs ?? 8000,
  );
  if (!response.ok) {
    const status = response.status;
    throw new RateIngestionError(
      "source_http_error",
      `Official rate source returned HTTP ${status}.`,
      {
        retryable: status === 408 || status === 429 || status >= 500,
        retryAfter: retryAfterValue(response),
      },
    );
  }
  const body = await readBoundedText(response);
  if (!body.trim()) {
    throw new RateIngestionError(
      "source_response_empty",
      "Official rate source returned an empty response.",
    );
  }
  return { body, status: response.status };
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function verifiedAtFrom(dependencies) {
  const value = (dependencies.now ?? (() => new Date()))();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new RateIngestionError(
      "verification_clock_invalid",
      "Rate source verification clock returned an invalid timestamp.",
    );
  }
  return date.toISOString();
}

function parseHtmlText(value) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseBoeDate(value, previous) {
  const match = value.trim().match(/^(\d{1,2}) ([A-Z][a-z]{2}) (\d{2})$/);
  if (!match || !MONTHS.has(match[2])) return null;
  const shortYear = Number(match[3]);
  let centuryStart = previous?.centuryStart ?? 2000;
  if (
    !previous &&
    shortYear !== BOE_TWO_DIGIT_YEAR_ANCHOR % 100
  ) {
    return null;
  }
  if (previous && shortYear > previous.shortYear) {
    if (previous.shortYear !== 0 || shortYear !== 99) return null;
    centuryStart -= 100;
  }
  const year = centuryStart + shortYear;
  const effectiveDate =
    `${year}-${MONTHS.get(match[2])}-${match[1].padStart(2, "0")}`;
  const parsedDate = new Date(`${effectiveDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== effectiveDate ||
    (previous && effectiveDate >= previous.effectiveDate)
  ) {
    return null;
  }
  return { effectiveDate, shortYear, centuryStart };
}

export async function parseBoeBankRateHistory(html, verifiedAt) {
  if (typeof html !== "string") {
    throw new TypeError("Bank of England response must be HTML text.");
  }
  const table = html.match(
    /<table\b(?=[^>]*\bid\s*=\s*["']stats-table["'])[^>]*>([\s\S]*?)<\/table>/i,
  );
  if (!table) throw new TypeError("Bank of England Bank Rate export table is missing.");

  const header = table[1].match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i)?.[1];
  const headers = [...(header ?? "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)]
    .map((match) => parseHtmlText(match[1]));
  if (
    headers.length !== 2 ||
    headers[0] !== "Date Changed" ||
    headers[1] !== "Rate"
  ) {
    throw new TypeError("Bank of England export columns do not match Date Changed and Rate.");
  }

  const body = table[1].match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i)?.[1];
  if (!body) throw new TypeError("Bank of England Bank Rate export rows are missing.");
  const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (!rows.length) throw new TypeError("Bank of England Bank Rate export has no observations.");

  const source = RATE_SOURCE_BY_ID.get("gb.bank-of-england");
  const verificationTime = Date.parse(verifiedAt);
  if (!Number.isFinite(verificationTime)) {
    throw new TypeError("Bank of England verification timestamp is invalid.");
  }
  const verificationDate = new Date(verificationTime).toISOString().slice(0, 10);
  const seenDates = new Set();
  const records = [];
  let previousDate = null;
  for (const row of rows) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map((match) => parseHtmlText(match[1]));
    if (cells.length !== 2) {
      throw new TypeError("Bank of England export row must contain a date and rate.");
    }
    const parsedDate = parseBoeDate(cells[0], previousDate);
    if (
      !parsedDate ||
      parsedDate.effectiveDate > verificationDate ||
      !/^-?(?:0|[1-9]\d*)(?:\.\d{1,8})?$/.test(cells[1])
    ) {
      throw new TypeError("Bank of England export contains an invalid date or rate.");
    }
    const { effectiveDate } = parsedDate;
    if (seenDates.has(effectiveDate)) {
      throw new TypeError("Bank of England export contains a duplicate effective date.");
    }
    seenDates.add(effectiveDate);
    previousDate = parsedDate;
    records.push(normalizeRateObservation(
      source.id,
      {
        effectiveDate,
        publishedDate: null,
        rateValue: cells[1],
        sourceRecordId: `bank-rate:${effectiveDate}`,
        officialSourceUrl: BOE_RATE_HISTORY_URL,
        parserVersion: source.parserVersion,
      },
      verifiedAt,
    ));
  }
  return records;
}

function parseJson(text, sourceName) {
  try {
    return JSON.parse(text);
  } catch {
    throw new RateIngestionError(
      "source_json_invalid",
      `${sourceName} response is not valid JSON.`,
    );
  }
}

function validateBocMetadata(payload, sourceName, requireSeriesName = false) {
  const details =
    payload?.seriesDetails?.V39079 ??
    payload?.seriesDetail?.V39079;
  if (
    (requireSeriesName && details?.name !== "V39079") ||
    details?.label !== "Target for the overnight rate (business daily)" ||
    details?.metadata?.unit !== "Percent" ||
    details?.metadata?.frequency !== "Business daily"
  ) {
    throw new RateIngestionError(
      "source_metadata_mismatch",
      `${sourceName} metadata does not identify the V39079 overnight rate target in percent.`,
    );
  }
}

export function parseBocV39079Observations(payload, verifiedAt) {
  const source = RATE_SOURCE_BY_ID.get("ca.bank-of-canada");
  validateBocMetadata(payload, "Bank of Canada V39079");
  if (!Array.isArray(payload.observations) || payload.observations.length === 0) {
    throw new TypeError("Bank of Canada V39079 response contains no observations.");
  }
  const seenDates = new Set();
  const records = [];
  for (const observation of payload.observations) {
    const effectiveDate = observation?.d;
    const rateValue = observation?.V39079?.v;
    if (typeof rateValue !== "string") {
      throw new TypeError("Bank of Canada V39079 observation has no rate value.");
    }
    if (seenDates.has(effectiveDate)) {
      throw new TypeError("Bank of Canada V39079 response contains a duplicate date.");
    }
    seenDates.add(effectiveDate);
    records.push(normalizeRateObservation(
      source.id,
      {
        effectiveDate,
        publishedDate: null,
        rateValue,
        sourceRecordId: `V39079:${effectiveDate}`,
        officialSourceUrl: BOC_OBSERVATIONS_URL,
        parserVersion: source.parserVersion,
      },
      verifiedAt,
    ));
  }
  return records;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === "\"" && input[index + 1] === "\"") {
        field += "\"";
        index += 1;
      } else if (character === "\"") {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === "\"" && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (quoted) throw new TypeError("ECB SDMX CSV contains an unterminated quoted field.");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  return rows;
}

export function parseEcbDepositFacilityCsv(csv, verifiedAt) {
  if (typeof csv !== "string") throw new TypeError("ECB SDMX response must be CSV text.");
  const rows = parseCsv(csv);
  const headers = rows[0];
  const required = [
    "KEY",
    "FREQ",
    "REF_AREA",
    "CURRENCY",
    "PROVIDER_FM",
    "INSTRUMENT_FM",
    "PROVIDER_FM_ID",
    "DATA_TYPE_FM",
    "TIME_PERIOD",
    "OBS_VALUE",
    "OBS_STATUS",
    "TITLE",
    "UNIT",
  ];
  if (!headers || required.some((name) => !headers.includes(name))) {
    throw new TypeError("ECB SDMX CSV is missing required series identity or observation columns.");
  }
  const column = Object.fromEntries(headers.map((name, index) => [name, index]));
  const source = RATE_SOURCE_BY_ID.get("ea.ecb");
  const seenDates = new Set();
  const records = [];
  for (const row of rows.slice(1)) {
    if (row.length !== headers.length) {
      throw new TypeError("ECB SDMX CSV observation has an unexpected number of columns.");
    }
    const get = (name) => row[column[name]];
    const title = get("TITLE");
    const observationStatus = get("OBS_STATUS");
    if (
      get("KEY") !== source.measureCode ||
      get("FREQ") !== "B" ||
      get("REF_AREA") !== "U2" ||
      get("CURRENCY") !== "EUR" ||
      get("PROVIDER_FM") !== "4F" ||
      get("INSTRUMENT_FM") !== "KR" ||
      get("PROVIDER_FM_ID") !== "DFR" ||
      get("DATA_TYPE_FM") !== "LEV" ||
      get("UNIT") !== "PCPA" ||
      !/deposit facility/i.test(title) ||
      /main refinancing|marginal lending/i.test(title)
    ) {
      throw new TypeError("ECB SDMX row is not the euro-area deposit facility rate series.");
    }
    if (observationStatus !== "A") {
      throw new TypeError("ECB SDMX observation has a missing or unaccepted OBS_STATUS.");
    }
    const effectiveDate = get("TIME_PERIOD");
    if (seenDates.has(effectiveDate)) {
      throw new TypeError("ECB SDMX CSV contains a duplicate effective date.");
    }
    seenDates.add(effectiveDate);
    records.push(normalizeRateObservation(
      source.id,
      {
        effectiveDate,
        publishedDate: null,
        rateValue: get("OBS_VALUE"),
        observationStatus,
        sourceRecordId: `${source.measureCode}:${effectiveDate}`,
        officialSourceUrl: ECB_DEPOSIT_FACILITY_URL,
        parserVersion: source.parserVersion,
      },
      verifiedAt,
    ));
  }
  if (!records.length) throw new TypeError("ECB SDMX CSV contains no deposit facility observations.");
  return records;
}

async function makeEvidence(requests, verifiedAt, parserVersion) {
  return {
    verifiedAt,
    parserVersion,
    requests,
  };
}

export async function fetchBoeBankRateHistory(dependencies = {}) {
  const response = await requestText(
    BOE_RATE_HISTORY_URL,
    dependencies,
    "text/html",
  );
  const verifiedAt = verifiedAtFrom(dependencies);
  let records;
  try {
    records = await parseBoeBankRateHistory(response.body, verifiedAt);
  } catch (error) {
    throw new RateIngestionError(
      "source_payload_invalid",
      error instanceof Error ? error.message : "Bank of England export could not be parsed.",
    );
  }
  return {
    records,
    evidence: await makeEvidence(
      [{
        endpointUrl: BOE_RATE_HISTORY_URL,
        httpStatus: response.status,
        bodySha256: await sha256Hex(response.body),
        recordCount: records.length,
      }],
      verifiedAt,
      RATE_SOURCE_BY_ID.get("gb.bank-of-england").parserVersion,
    ),
  };
}

export async function fetchBocV39079(dependencies = {}) {
  const metadataResponse = await requestText(
    BOC_SERIES_METADATA_URL,
    dependencies,
    "application/json",
  );
  const metadataPayload = parseJson(metadataResponse.body, "Bank of Canada metadata");
  try {
    validateBocMetadata(metadataPayload, "Bank of Canada series", true);
  } catch (error) {
    throw new RateIngestionError(
      "source_metadata_mismatch",
      error instanceof Error ? error.message : "Bank of Canada series metadata mismatch.",
    );
  }

  const observationsResponse = await requestText(
    BOC_OBSERVATIONS_URL,
    dependencies,
    "application/json",
  );
  const observationsPayload = parseJson(observationsResponse.body, "Bank of Canada observations");
  const verifiedAt = verifiedAtFrom(dependencies);
  let records;
  try {
    records = await parseBocV39079Observations(observationsPayload, verifiedAt);
  } catch (error) {
    throw new RateIngestionError(
      "source_payload_invalid",
      error instanceof Error ? error.message : "Bank of Canada observations could not be parsed.",
    );
  }
  return {
    records,
    evidence: await makeEvidence(
      [
        {
          endpointUrl: BOC_SERIES_METADATA_URL,
          httpStatus: metadataResponse.status,
          bodySha256: await sha256Hex(metadataResponse.body),
          recordCount: 1,
        },
        {
          endpointUrl: BOC_OBSERVATIONS_URL,
          httpStatus: observationsResponse.status,
          bodySha256: await sha256Hex(observationsResponse.body),
          recordCount: records.length,
        },
      ],
      verifiedAt,
      RATE_SOURCE_BY_ID.get("ca.bank-of-canada").parserVersion,
    ),
  };
}

export async function fetchEcbDepositFacilityRate(dependencies = {}) {
  const response = await requestText(
    ECB_DEPOSIT_FACILITY_URL,
    dependencies,
    "text/csv",
  );
  const verifiedAt = verifiedAtFrom(dependencies);
  let records;
  try {
    records = await parseEcbDepositFacilityCsv(response.body, verifiedAt);
  } catch (error) {
    throw new RateIngestionError(
      "source_payload_invalid",
      error instanceof Error ? error.message : "ECB SDMX data could not be parsed.",
    );
  }
  return {
    records,
    evidence: await makeEvidence(
      [{
        endpointUrl: ECB_DEPOSIT_FACILITY_URL,
        httpStatus: response.status,
        bodySha256: await sha256Hex(response.body),
        recordCount: records.length,
      }],
      verifiedAt,
      RATE_SOURCE_BY_ID.get("ea.ecb").parserVersion,
    ),
  };
}

export const RATE_ADAPTERS = new Map([
  ["gb.bank-of-england", fetchBoeBankRateHistory],
  ["ca.bank-of-canada", fetchBocV39079],
  ["ea.ecb", fetchEcbDepositFacilityRate],
]);
