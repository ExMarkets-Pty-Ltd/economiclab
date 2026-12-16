import {
  callCalendarRpc,
  getCalendarDatabaseConfig,
} from "../calendar/database.mjs";

export { getCalendarDatabaseConfig };

export function persistRateObservations(
  env,
  sourceId,
  records,
  attempts,
  evidence,
  startedAt,
  dependencies = {},
) {
  return callCalendarRpc(
    env,
    "ingest_central_bank_rate_observations",
    {
      p_source_id: sourceId,
      p_records: records,
      p_attempt: attempts,
      p_evidence: evidence,
      p_started_at: startedAt,
    },
    dependencies,
  );
}

export function recordRateIngestionFailure(
  env,
  sourceId,
  error,
  attempts,
  endpointUrl,
  parserVersion,
  startedAt,
  dependencies = {},
) {
  return callCalendarRpc(
    env,
    "record_central_bank_rate_ingestion_failure",
    {
      p_source_id: sourceId,
      p_error_code: error.code ?? "connector_or_persistence_failed",
      p_message: error.message ?? "Unknown central-bank rate ingestion failure.",
      p_attempt: attempts,
      p_endpoint_url: endpointUrl,
      p_parser_version: parserVersion,
      p_started_at: startedAt,
    },
    dependencies,
  );
}
