import { RateIngestionError } from "./errors.mjs";
import {
  getCalendarDatabaseConfig,
  persistRateObservations,
  recordRateIngestionFailure,
} from "./database.mjs";
import { RATE_ADAPTERS } from "./adapters.mjs";
import { RATE_SOURCES } from "./sources.mjs";

const MAX_ATTEMPTS = 3;
const BASE_RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;

function nowDate(dependencies) {
  const value = (dependencies.now ?? (() => new Date()))();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("Central-bank rate ingestion clock returned an invalid timestamp.");
  }
  return date;
}

export function retryAfterMs(value, now = new Date()) {
  if (typeof value !== "string" || !value.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_MS, Math.ceil(seconds * 1000));
  }
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  return Math.min(MAX_RETRY_MS, Math.max(0, date - now.getTime()));
}

export function retryDelayMs(attempt) {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError("Retry attempt must be a positive integer.");
  }
  return Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** (attempt - 1));
}

function shouldRetry(error) {
  if (error instanceof RateIngestionError) return error.retryable;
  if (typeof error?.retryable === "boolean") return error.retryable;
  const status = error?.status;
  if (Number.isInteger(status)) return status === 408 || status === 429 || status >= 500;
  return true;
}

async function executeWithRetry(operation, dependencies) {
  const maxAttempts = dependencies.maxAttempts ?? MAX_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
    throw new RangeError("Rate ingestion maxAttempts must be between one and five.");
  }
  const sleep =
    dependencies.sleep ??
    ((delay) => new Promise((resolve) => setTimeout(resolve, delay)));
  let lastError;
  let attemptsMade = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsMade = attempt;
    try {
      return { result: await operation(attempt), attempts: attempt };
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts || !shouldRetry(error)) break;
      const currentTime = nowDate(dependencies);
      const serverDelay = retryAfterMs(error?.retryAfter, currentTime);
      await sleep(serverDelay ?? retryDelayMs(attempt));
    }
  }
  const failure = lastError instanceof Error
    ? lastError
    : new Error("Unknown rate ingestion failure.");
  failure.attempts = attemptsMade;
  throw failure;
}

function logIngestion(dependencies, level, details) {
  const logger = dependencies.logger ?? console;
  const write = logger[level];
  if (typeof write === "function") {
    write.call(logger, "Central-bank rate ingestion", details);
  }
}

function validAdapterEvidence(evidence, source, recordCount, now) {
  const verifiedAt = Date.parse(evidence?.verifiedAt ?? "");
  const requests = evidence?.requests;
  return Boolean(
    Number.isFinite(verifiedAt) &&
    verifiedAt <= now.getTime() + 60_000 &&
    evidence.parserVersion === source.parserVersion &&
    Array.isArray(requests) &&
    requests.length > 0 &&
    requests.every((request) => {
      try {
        return (
          new URL(request.endpointUrl).protocol === "https:" &&
          Number.isInteger(request.httpStatus) &&
          request.httpStatus >= 200 &&
          request.httpStatus < 300 &&
          /^[a-f0-9]{64}$/.test(request.bodySha256 ?? "") &&
          Number.isInteger(request.recordCount) &&
          request.recordCount > 0
        );
      } catch {
        return false;
      }
    }) &&
    requests.at(-1).recordCount === recordCount
  );
}

async function recordFailure(
  env,
  source,
  error,
  attempts,
  startedAt,
  dependencies,
) {
  try {
    if (dependencies.recordRateIngestionFailure) {
      await dependencies.recordRateIngestionFailure({
        env,
        source,
        error,
        attempts,
        startedAt,
      });
    } else {
      await recordRateIngestionFailure(
        env,
        source.id,
        error,
        attempts,
        source.endpointUrl,
        source.parserVersion,
        startedAt,
        dependencies,
      );
    }
    return true;
  } catch (loggingError) {
    logIngestion(dependencies, "error", {
      event: "rate_ingestion_failure_not_persisted",
      sourceId: source.id,
      errorCode: error.code ?? "connector_or_persistence_failed",
      loggingError:
        loggingError instanceof Error ? loggingError.name : "UnknownError",
    });
    return false;
  }
}

async function runSource(env, source, adapter, dependencies) {
  const startedAt = nowDate(dependencies).toISOString();
  let fetchAttempts = 0;
  let stage = "fetch";
  try {
    const fetched = await executeWithRetry(
      () => adapter({
        ...dependencies,
        now: dependencies.now ?? (() => new Date()),
      }),
      dependencies,
    );
    fetchAttempts = fetched.attempts;
    if (
      !fetched.result ||
      !Array.isArray(fetched.result.records) ||
      fetched.result.records.length === 0 ||
      !validAdapterEvidence(
        fetched.result.evidence,
        source,
        fetched.result.records.length,
        nowDate(dependencies),
      ) ||
      fetched.result.records.some((record) =>
        record.sourceId !== source.id ||
        record.measureCode !== source.measureCode ||
        record.parserVersion !== source.parserVersion
      )
    ) {
      throw new RateIngestionError(
        "adapter_result_invalid",
        "Rate source adapter returned no records or parser evidence.",
      );
    }

    const persist = dependencies.persistRateObservations ??
      ((sourceId, records, attempt, evidence, startTime) =>
        persistRateObservations(
          env,
          sourceId,
          records,
          attempt,
          evidence,
          startTime,
          dependencies,
        ));
    stage = "persistence";
    const persisted = await executeWithRetry(
      (persistenceAttempt) => persist(
        source.id,
        fetched.result.records,
        fetchAttempts + persistenceAttempt,
        fetched.result.evidence,
        startedAt,
      ),
      dependencies,
    );
    const attempts = fetchAttempts + persisted.attempts;
    const result = {
      sourceId: source.id,
      status: "succeeded",
      attempts,
      fetchAttempts,
      persistenceAttempts: persisted.attempts,
      records: fetched.result.records.length,
      persisted: persisted.result,
      verifiedAt: fetched.result.evidence.verifiedAt,
    };
    logIngestion(dependencies, "info", {
      event: "rate_source_ingested",
      sourceId: result.sourceId,
      status: result.status,
      attempts: result.attempts,
      persistenceAttempts: result.persistenceAttempts,
      records: result.records,
      verifiedAt: result.verifiedAt,
    });
    return result;
  } catch (error) {
    const failedFetchAttempts = stage === "persistence"
      ? fetchAttempts
      : error?.attempts ?? Math.max(fetchAttempts, 1);
    const failedPersistenceAttempts = stage === "persistence"
      ? error?.attempts ?? 1
      : 0;
    const attempts = failedFetchAttempts + failedPersistenceAttempts;
    const logged = await recordFailure(
      env,
      source,
      error instanceof Error ? error : new Error("Unknown rate ingestion failure."),
      attempts,
      startedAt,
      dependencies,
    );
    const result = {
      sourceId: source.id,
      status: logged ? "failed" : "failed_unlogged",
      attempts,
      fetchAttempts: failedFetchAttempts,
      persistenceAttempts: failedPersistenceAttempts,
      errorCode: error?.code ?? "connector_or_persistence_failed",
      error: error instanceof Error ? error.message : "Unknown rate ingestion failure.",
    };
    logIngestion(dependencies, "error", {
      event: "rate_source_ingestion_failed",
      ...result,
    });
    return result;
  }
}

export async function runCentralBankRatesIngestion(env = {}, dependencies = {}) {
  if (!dependencies.persistRateObservations && !getCalendarDatabaseConfig(env)) {
    return {
      status: "skipped",
      reason: "database_not_configured",
      sources: [],
    };
  }

  const adapters = dependencies.adapters ?? RATE_ADAPTERS;
  const results = await Promise.all(
    RATE_SOURCES.map((source) => {
      const adapter = adapters.get(source.id);
      if (!adapter) {
        return Promise.resolve({
          sourceId: source.id,
          status: "connector_not_implemented",
        });
      }
      return runSource(env, source, adapter, dependencies);
    }),
  );
  const failed = results.some((result) =>
    ["failed", "failed_unlogged"].includes(result.status),
  );
  const succeeded = results.some((result) => result.status === "succeeded");
  return {
    status: failed ? succeeded ? "partial" : "failed" : "succeeded",
    sources: results,
  };
}
