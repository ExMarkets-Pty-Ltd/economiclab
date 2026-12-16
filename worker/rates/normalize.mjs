import { RATE_SOURCE_BY_ID, RATE_SOURCES } from "./sources.mjs";

const RATE_VALUE = /^-?(?:0|[1-9]\d{0,9})(?:\.\d{1,8})?$/;
const TIMEZONE_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/i;

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidTimestamp(value, now) {
  return (
    typeof value === "string" &&
    TIMEZONE_SUFFIX.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    Date.parse(value) <= now.getTime() + 60_000
  );
}

function parseRateValue(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new TypeError("Rate value must be a decimal string or number.");
  }
  const normalized = String(value).trim();
  if (!RATE_VALUE.test(normalized)) {
    throw new TypeError("Rate value must be a finite decimal with at most eight places.");
  }
  return normalized;
}

export function normalizeRateObservation(
  sourceId,
  observation,
  verifiedAt,
  now = new Date(),
) {
  const source = RATE_SOURCE_BY_ID.get(sourceId);
  if (!source) throw new TypeError(`Unsupported central-bank rate source: ${sourceId}.`);
  if (!observation || typeof observation !== "object" || Array.isArray(observation)) {
    throw new TypeError("Rate observation must be an object.");
  }
  if (
    (sourceId === "ea.ecb" && observation.observationStatus !== "A") ||
    (sourceId !== "ea.ecb" && observation.observationStatus != null)
  ) {
    throw new TypeError("Rate observation status is not accepted for this source.");
  }
  if (!isValidTimestamp(verifiedAt, now)) {
    throw new TypeError("Rate verification timestamp must include a timezone and cannot be future-dated.");
  }
  if (!isValidIsoDate(observation.effectiveDate)) {
    throw new TypeError("Rate observation must include a valid effective date.");
  }
  if (
    observation.publishedDate !== null &&
    observation.publishedDate !== undefined &&
    !isValidIsoDate(observation.publishedDate)
  ) {
    throw new TypeError("Rate publication date must be a valid calendar date.");
  }
  if (
    observation.publishedDate &&
    observation.publishedDate > verifiedAt.slice(0, 10)
  ) {
    throw new TypeError("Rate publication date cannot be later than its verification date.");
  }
  if (
    typeof observation.sourceRecordId !== "string" ||
    !observation.sourceRecordId.trim() ||
    observation.sourceRecordId.length > 200
  ) {
    throw new TypeError("Rate observation must include a source record identifier.");
  }
  let sourceUrl;
  try {
    sourceUrl = new URL(observation.officialSourceUrl);
  } catch {
    throw new TypeError("Official source URL must be a valid HTTPS URL.");
  }
  if (sourceUrl.protocol !== "https:") {
    throw new TypeError("Official source URL must use HTTPS.");
  }
  if (
    sourceUrl.origin !== new URL(source.endpointUrl).origin ||
    sourceUrl.username ||
    sourceUrl.password ||
    sourceUrl.hash
  ) {
    throw new TypeError("Official source URL must remain on the configured source host.");
  }
  if (
    typeof observation.parserVersion !== "string" ||
    !observation.parserVersion.trim()
  ) {
    throw new TypeError("Rate observation must include parser version metadata.");
  }

  const rateValue = parseRateValue(observation.rateValue);
  return {
    sourceId: source.id,
    countryCode: source.countryCode,
    countryName: source.countryName,
    currencyCode: source.currencyCode,
    centralBank: source.centralBank,
    sourceName: source.sourceName,
    measureCode: source.measureCode,
    measureName: source.measureName,
    unit: source.unit,
    sourceUnit: source.sourceUnit,
    rateValue,
    observationStatus: observation.observationStatus ?? null,
    effectiveDate: observation.effectiveDate,
    publishedDate: observation.publishedDate ?? null,
    lastVerifiedAt: verifiedAt,
    officialSourceUrl: sourceUrl.href,
    sourceRecordId: observation.sourceRecordId.trim(),
    attributionText: source.attributionText,
    changeNotice: source.changeNotice,
    licenseName: source.licenseName,
    licenseUrl: source.licenseUrl,
    termsUrl: source.termsUrl,
    parserVersion: observation.parserVersion,
  };
}

function canonicalRateValue(value) {
  const text = String(value);
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  const normalizedFraction = fraction.replace(/0+$/, "");
  const isZero = /^0+$/.test(whole) && !normalizedFraction;
  const sign = negative && !isZero ? "-" : "";
  return `${sign}${whole}${
    normalizedFraction ? `.${normalizedFraction}` : ""
  }`;
}

export function rateObservationDisposition(existingRecords, candidate) {
  const metadataFields = [
    "countryCode",
    "countryName",
    "currencyCode",
    "centralBank",
    "sourceName",
    "measureCode",
    "measureName",
    "unit",
    "sourceUnit",
    "publishedDate",
    "observationStatus",
    "officialSourceUrl",
    "sourceRecordId",
    "attributionText",
    "changeNotice",
    "licenseName",
    "licenseUrl",
    "termsUrl",
    "parserVersion",
  ];
  const sameDate = existingRecords.filter(
    (record) =>
      record.sourceId === candidate.sourceId &&
      record.effectiveDate === candidate.effectiveDate,
  );
  const latest = sameDate.sort((left, right) =>
    (right.revision ?? 0) - (left.revision ?? 0),
  )[0];
  if (
    latest &&
    canonicalRateValue(latest.rateValue) === canonicalRateValue(candidate.rateValue) &&
    metadataFields.every(
      (field) => (latest[field] ?? null) === (candidate[field] ?? null),
    )
  ) {
    return "unchanged";
  }
  return sameDate.length ? "correction" : "new";
}

function localDateInZone(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getCurrentCentralBankRates(records, now = new Date()) {
  const bySource = new Map();
  for (const source of RATE_SOURCES) {
    const sourceRecords = records
      .filter(
        (record) =>
          record.sourceId === source.id &&
          isValidIsoDate(record.effectiveDate) &&
          record.effectiveDate <= localDateInZone(now, source.timeZone),
      )
      .sort((left, right) => {
        const byDate = right.effectiveDate.localeCompare(left.effectiveDate);
        if (byDate) return byDate;
        const byRevision = (right.revision ?? 0) - (left.revision ?? 0);
        if (byRevision) return byRevision;
        const leftVerified = Date.parse(left.lastVerifiedAt ?? "") || 0;
        const rightVerified = Date.parse(right.lastVerifiedAt ?? "") || 0;
        return rightVerified - leftVerified;
      });
    const latest = sourceRecords[0];
    if (!latest) continue;

    const verifiedAt = Date.parse(latest.lastVerifiedAt ?? "");
    const isStale =
      !Number.isFinite(verifiedAt) ||
      now.getTime() - verifiedAt > source.staleAfterSeconds * 1000;
    bySource.set(source.id, {
      ...latest,
      status: isStale ? "stale" : "current",
    });
  }
  return RATE_SOURCES.flatMap((source) =>
    bySource.has(source.id) ? [bySource.get(source.id)] : [],
  );
}
