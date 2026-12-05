const PRECISIONS = new Set(["date", "hour", "minute", "second", "unknown"]);
const IMPACTS = new Set(["low", "medium", "high", "unknown"]);
const STATUSES = new Set([
  "scheduled",
  "released",
  "delayed",
  "cancelled",
  "postponed",
  "unknown",
]);

export function normalizeScheduleRecord(record, retrievedAt = new Date().toISOString()) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("Schedule record must be an object.");
  }
  const requiredText = [
    "sourceId",
    "datasetId",
    "sourceEventId",
    "countryCode",
    "currency",
    "name",
  ];
  for (const field of requiredText) {
    if (typeof record[field] !== "string" || !record[field].trim()) {
      throw new TypeError(`Schedule record is missing ${field}.`);
    }
  }
  if (!/^[A-Z]{2}$/.test(record.countryCode) || !/^[A-Z]{3}$/.test(record.currency)) {
    throw new TypeError("Schedule country and currency codes are invalid.");
  }
  if (!validDate(record.scheduledDate)) {
    throw new TypeError("Schedule record must include a valid scheduled date.");
  }
  if (!validDate(record.sourceScheduledDate ?? record.scheduledDate)) {
    throw new TypeError("Source schedule date must be a valid calendar date.");
  }
  if (record.scheduledAtUtc !== null && record.scheduledAtUtc !== undefined) {
    const timestamp = Date.parse(record.scheduledAtUtc);
    if (!Number.isFinite(timestamp) || !/Z$/.test(record.scheduledAtUtc)) {
      throw new TypeError("Exact schedule times must be represented in UTC.");
    }
  }

  const timePrecision = record.timePrecision ?? "unknown";
  const impact = record.impact ?? "unknown";
  const status = record.eventStatus ?? "unknown";
  if (!PRECISIONS.has(timePrecision) || !IMPACTS.has(impact) || !STATUSES.has(status)) {
    throw new TypeError("Schedule record contains an unsupported classification.");
  }
  if (
    timePrecision === "date" &&
    (record.scheduledAtUtc != null ||
      record.sourceLocalTime != null ||
      record.sourceTimezone != null ||
      record.sourceUtcOffset != null)
  ) {
    throw new TypeError("Date-only schedules cannot include a time or timezone.");
  }

  const sourceUrl = record.officialSourceUrl ?? null;
  if (sourceUrl !== null) {
    let parsed;
    try {
      parsed = new URL(sourceUrl);
    } catch {
      throw new TypeError("Official source URL must be a valid HTTPS URL.");
    }
    if (parsed.protocol !== "https:") {
      throw new TypeError("Official source URL must use HTTPS.");
    }
  }

  const sourcePublishedAt = record.sourcePublishedAt ?? null;
  if (
    sourcePublishedAt !== null &&
    (!Number.isFinite(Date.parse(sourcePublishedAt)) || !/(?:[zZ]|[+-]\d{2}:\d{2})$/.test(sourcePublishedAt))
  ) {
    throw new TypeError("Source publication timestamps must include an explicit timezone.");
  }

  return {
    sourceId: record.sourceId,
    datasetId: record.datasetId,
    sourceEventId: record.sourceEventId,
    sourceRawRecord: record.sourceRawRecord ?? null,
    countryCode: record.countryCode,
    currency: record.currency,
    name: record.name.trim(),
    description: typeof record.description === "string" ? record.description : null,
    category: typeof record.category === "string" ? record.category : "other",
    impact,
    scheduledDate: record.scheduledDate,
    scheduledAtUtc: record.scheduledAtUtc ?? null,
    sourceScheduledDate: record.sourceScheduledDate ?? record.scheduledDate,
    sourceLocalTime: record.sourceLocalTime ?? null,
    sourceTimezone: record.sourceTimezone ?? null,
    sourceUtcOffset: record.sourceUtcOffset ?? null,
    timePrecision,
    eventStatus: status,
    referencePeriod: record.referencePeriod ?? null,
    sourcePublishedAt,
    officialSourceUrl: sourceUrl,
    actual: null,
    consensusForecast: null,
    previous: null,
    revisedPrevious: null,
    economicLabForecast: null,
    retrievedAt,
  };
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}
