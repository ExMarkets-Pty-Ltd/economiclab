import { SOURCES } from "./registry.mjs";
import { BEA_DATASET_ID, fetchBeaSchedule } from "./adapters/bea.mjs";
import {
  callCalendarRpc,
  getCalendarDatabaseConfig,
  selectCalendarRows,
} from "./database.mjs";

export const ADAPTERS = new Map([[BEA_DATASET_ID, fetchBeaSchedule]]);
const MAX_ATTEMPTS = 3;
const BASE_RETRY_MS = 1000;
const MAX_RETRY_MS = 60000;
const MAX_RESPONSE_BODY_BYTES = 5 * 1024 * 1024;
const MAX_RESPONSE_BODY_BASE64_LENGTH = 6990508;

function readPermission(permissions, camelCase, snakeCase) {
  return permissions?.[camelCase] ?? permissions?.[snakeCase] ?? null;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function retryDelayMs(attempt, random = Math.random) {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError("Retry attempt must be a positive integer.");
  }
  const exponential = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** (attempt - 1));
  return Math.round(Math.min(MAX_RETRY_MS, exponential * (0.75 + random() * 0.5)));
}

export function isPublicIngestionAllowed(permissions, now = new Date()) {
  const storage = readPermission(permissions, "storagePermissionStatus", "storage_permission_status");
  const display = readPermission(permissions, "publicDisplayPermissionStatus", "public_display_permission_status");
  const redistribution = readPermission(permissions, "apiRedistributionPermissionStatus", "api_redistribution_permission_status");
  const termsUrl = readPermission(permissions, "termsUrl", "terms_url");
  const evidenceUrl = readPermission(permissions, "evidenceUrl", "evidence_url");
  const evidenceNote = readPermission(permissions, "evidenceNote", "evidence_note");
  const verifiedAt = readPermission(permissions, "verifiedAt", "verified_at");
  const verifiedBy = readPermission(permissions, "verifiedBy", "verified_by");
  const attribution = readPermission(permissions, "attributionText", "attribution_text");
  const reviewDueAt = readPermission(permissions, "reviewDueAt", "review_due_at");
  const expiresAt = readPermission(permissions, "expiresAt", "expires_at");
  const revokedAt = readPermission(permissions, "revokedAt", "revoked_at");
  const datasetId = readPermission(permissions, "datasetId", "dataset_id");
  const sourceId = readPermission(permissions, "sourceId", "source_id");
  const licenseClass = readPermission(permissions, "licenseClass", "license_class");
  const today = now.toISOString().slice(0, 10);

  return Boolean(
    typeof datasetId === "string" &&
    datasetId.trim() &&
    typeof sourceId === "string" &&
    sourceId.trim() &&
    licenseClass === "A" &&
    storage === "approved" &&
    display === "approved" &&
    redistribution === "approved" &&
    isHttpsUrl(termsUrl) &&
    isHttpsUrl(evidenceUrl) &&
    typeof evidenceNote === "string" &&
    evidenceNote.trim() &&
    Number.isFinite(Date.parse(verifiedAt)) &&
    Date.parse(verifiedAt) <= now.getTime() &&
    typeof verifiedBy === "string" &&
    verifiedBy.trim() &&
    typeof attribution === "string" &&
    attribution.trim() &&
    typeof reviewDueAt === "string" &&
    reviewDueAt >= today &&
    (!expiresAt || Date.parse(expiresAt) > now.getTime()) &&
    !revokedAt
  );
}

async function validateAdapterResult(result) {
  if (!result || typeof result !== "object" || !Array.isArray(result.records)) {
    throw new TypeError("Source adapter must return records and live response evidence.");
  }
  if (!result.records.length) {
    throw new TypeError("Source adapter returned an empty live dataset.");
  }
  const evidence = result.evidence;
  const receivedAtMs = Date.parse(evidence?.receivedAt);
  const nowMs = Date.now();
  if (
    !evidence ||
    evidence.origin !== "live" ||
    !isHttpsUrl(evidence.endpointUrl) ||
    !Number.isInteger(evidence.httpStatus) ||
    evidence.httpStatus < 200 ||
    evidence.httpStatus >= 300 ||
    !Number.isFinite(receivedAtMs) ||
    receivedAtMs > nowMs + 5 * 60 * 1000 ||
    receivedAtMs < nowMs - 30 * 60 * 1000 ||
    !/^[a-f0-9]{64}$/.test(evidence.bodySha256 ?? "") ||
    typeof evidence.responseBodyBase64 !== "string" ||
    evidence.responseBodyBase64.length === 0 ||
    evidence.responseBodyBase64.length > MAX_RESPONSE_BODY_BASE64_LENGTH ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      evidence.responseBodyBase64,
    ) ||
    evidence.recordCount !== result.records.length ||
    typeof evidence.adapterVersion !== "string" ||
    !evidence.adapterVersion.trim()
  ) {
    throw new TypeError("Source adapter returned invalid or non-live response evidence.");
  }
  const bodyBytes = Uint8Array.from(
    atob(evidence.responseBodyBase64),
    (character) => character.charCodeAt(0),
  );
  const digest = await crypto.subtle.digest("SHA-256", bodyBytes);
  const calculatedHash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (
    bodyBytes.length < 1 ||
    bodyBytes.length > MAX_RESPONSE_BODY_BYTES ||
    calculatedHash !== evidence.bodySha256.toLowerCase()
  ) {
    throw new TypeError("Source adapter response body hash does not match the fetched bytes.");
  }
  return result;
}

export async function executeAdapterWithRetry(
  adapter,
  context,
  {
    maxAttempts = MAX_ATTEMPTS,
    sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
    random = Math.random,
  } = {},
) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await validateAdapterResult(await adapter(context));
      return {
        status: "succeeded",
        attempts: attempt,
        records: result.records,
        evidence: result.evidence,
      };
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) await sleep(retryDelayMs(attempt, random));
    }
  }
  return {
    status: "failed",
    attempts: maxAttempts,
    error: lastError instanceof Error ? lastError.message : "Unknown connector error.",
  };
}

export async function runRegisteredAdapters(
  datasetPermissions,
  dependencies = {},
) {
  const sourcesById = new Map(SOURCES.map((source) => [source.id, source]));
  const results = [];

  for (const permissions of datasetPermissions) {
    const datasetId = permissions.datasetId ?? permissions.dataset_id;
    const sourceId = permissions.sourceId ?? permissions.source_id;
    const adapter = ADAPTERS.get(datasetId);
    if (!adapter || !sourcesById.has(sourceId)) {
      results.push({ datasetId, sourceId, status: "connector_not_implemented" });
      continue;
    }
    if (!isPublicIngestionAllowed(permissions)) {
      results.push({ datasetId, sourceId, status: "blocked_by_license" });
      continue;
    }
    const result = await executeAdapterWithRetry(
      adapter,
      dependencies,
      dependencies.retryOptions,
    );
    results.push({ datasetId, sourceId, ...result });
  }
  return results;
}

export async function runCalendarIngestion(env = {}, dependencies = {}) {
  if (!getCalendarDatabaseConfig(env)) {
    return { status: "skipped", reason: "database_not_configured", sources: [] };
  }

  const registry = new Map(SOURCES.map((source) => [source.id, source]));
  const datasetIds = [...ADAPTERS.keys()];
  const sourceResults = await selectCalendarRows(
    env,
    "internal_calendar_dataset_permissions",
    {
      select: [
        "source_id",
        "dataset_id",
        "dataset_status",
        "license_class",
        "storage_permission_status",
        "public_display_permission_status",
        "api_redistribution_permission_status",
        "terms_url",
        "evidence_url",
        "evidence_note",
        "verified_at",
        "verified_by",
        "attribution_text",
        "review_due_at",
        "expires_at",
        "revoked_at",
      ].join(","),
      dataset_id: `in.(${datasetIds.join(",")})`,
    },
    dependencies,
  );
  const results = [];

  for (const permissions of sourceResults.rows) {
    const sourceId = permissions.source_id;
    const datasetId = permissions.dataset_id;
    const source = registry.get(sourceId);
    const adapter = ADAPTERS.get(datasetId);
    if (!source || !adapter) continue;

    if (permissions.dataset_status === "disabled") {
      results.push({ sourceId, datasetId, status: "disabled" });
      continue;
    }
    if (!["implemented", "live_tested", "operational"].includes(permissions.dataset_status)) {
      results.push({ sourceId, datasetId, status: "connector_not_implemented" });
      continue;
    }
    if (!isPublicIngestionAllowed(permissions)) {
      results.push({ sourceId, datasetId, status: "blocked_by_license" });
      continue;
    }

    const result = await executeAdapterWithRetry(
      adapter,
      dependencies,
      dependencies.retryOptions,
    );
    if (result.status === "failed") {
      const error = await recordIngestionFailure(
        env,
        datasetId,
        result.error,
        result.attempts,
        dependencies,
      );
      results.push({
        sourceId,
        datasetId,
        status: error ? "failed" : "failed_unlogged",
        attempts: result.attempts,
      });
      continue;
    }

    try {
      const persisted = await callCalendarRpc(
        env,
        "ingest_calendar_schedule",
        {
          p_dataset_id: datasetId,
          p_records: result.records,
          p_attempt: result.attempts,
          p_run_mode: "scheduled_live",
          p_run_evidence: result.evidence,
        },
        dependencies,
      );
      results.push({
        sourceId,
        datasetId,
        status: "succeeded",
        attempts: result.attempts,
        records: result.records.length,
        run: persisted,
      });
    } catch (error) {
      const logged = await recordIngestionFailure(
        env,
        datasetId,
        error instanceof Error ? error.message : "Database persistence failed.",
        result.attempts,
        dependencies,
      );
      results.push({
        sourceId,
        datasetId,
        status: logged ? "failed" : "failed_unlogged",
        attempts: result.attempts,
      });
    }
  }

  if (!results.length) {
    return {
      status: "skipped",
      reason: "no_registered_adapters_available",
      sources: [],
    };
  }

  const failed = results.some((result) =>
    ["failed", "failed_unlogged"].includes(result.status),
  );
  const succeeded = results.some((result) => result.status === "succeeded");
  const allBlocked = results.length > 0 &&
    results.every((result) => ["blocked_by_license", "disabled"].includes(result.status));
  return {
    status: failed
      ? succeeded ? "partial" : "failed"
      : allBlocked ? "skipped" : "succeeded",
    ...(allBlocked ? { reason: "no_enabled_datasets_have_approved_public_data_rights" } : {}),
    sources: results,
  };
}

async function recordIngestionFailure(env, datasetId, message, attempt, dependencies) {
  try {
    await callCalendarRpc(
      env,
      "record_calendar_ingestion_failure",
      {
        p_dataset_id: datasetId,
        p_error_code: "connector_or_persistence_failed",
        p_message: message,
        p_attempt: attempt,
        p_retry_after_seconds: Math.ceil(retryDelayMs(attempt) / 1000),
      },
      dependencies,
    );
    return true;
  } catch (error) {
    console.error("Calendar ingestion failure could not be recorded", {
      datasetId,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return false;
  }
}
