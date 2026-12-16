import { fetchWithTimeout, getFetchImplementation } from "../functions/shared.mjs";

export class CalendarDatabaseError extends Error {
  constructor(
    code,
    message,
    status = 503,
    { retryable = false, retryAfter = null } = {},
  ) {
    super(message);
    this.name = "CalendarDatabaseError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}

function retryAfterValue(response) {
  const value = response.headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return value;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

export function getCalendarDatabaseConfig(env = {}) {
  const baseUrl = env.PUBLIC_CALENDAR_DATABASE_URL?.trim().replace(/\/+$/, "");
  const serviceKey = env.PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY?.trim();
  if (!baseUrl || !serviceKey) return null;

  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new CalendarDatabaseError(
      "database_configuration_invalid",
      "The public calendar database configuration is invalid.",
      500,
    );
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".supabase.co") ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new CalendarDatabaseError(
      "database_configuration_invalid",
      "The public calendar database URL must use HTTPS.",
      500,
    );
  }
  return { baseUrl, serviceKey };
}

export async function selectCalendarRows(
  env,
  resource,
  query,
  dependencies = {},
) {
  const config = getCalendarDatabaseConfig(env);
  if (!config) {
    throw new CalendarDatabaseError(
      "database_not_configured",
      "The independent public calendar database is not configured.",
    );
  }

  const url = new URL(`${config.baseUrl}/rest/v1/${resource}`);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, String(value));
  }

  const fetchImpl = getFetchImplementation(dependencies);
  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          Accept: "application/json",
          Prefer: "count=exact",
        },
      },
      dependencies.timeoutMs ?? 8000,
    );
  } catch (error) {
    console.error("Public calendar database request failed", {
      resource,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    throw new CalendarDatabaseError(
      "database_unavailable",
      "The public calendar database could not be reached.",
      503,
      { retryable: true },
    );
  }

  if (!response.ok) {
    console.error("Public calendar database returned an error", {
      resource,
      status: response.status,
    });
    throw new CalendarDatabaseError(
      "database_query_failed",
      "The public calendar database request failed.",
      response.status,
      {
        retryable: isRetryableStatus(response.status),
        retryAfter: retryAfterValue(response),
      },
    );
  }

  let rows;
  try {
    rows = await response.json();
  } catch {
    throw new CalendarDatabaseError(
      "database_response_invalid",
      "The public calendar database returned an invalid response.",
    );
  }
  if (!Array.isArray(rows)) {
    throw new CalendarDatabaseError(
      "database_response_invalid",
      "The public calendar database returned an invalid response.",
    );
  }

  const contentRange = response.headers.get("Content-Range");
  const totalText = contentRange?.split("/")[1];
  const total = totalText && totalText !== "*" ? Number(totalText) : null;
  return {
    rows,
    total: Number.isSafeInteger(total) && total >= 0 ? total : null,
  };
}

export async function callCalendarRpc(env, functionName, body, dependencies = {}) {
  const config = getCalendarDatabaseConfig(env);
  if (!config) {
    throw new CalendarDatabaseError(
      "database_not_configured",
      "The independent public calendar database is not configured.",
    );
  }
  if (!/^[a-z][a-z0-9_]*$/.test(functionName)) {
    throw new TypeError("Calendar database function name is invalid.");
  }

  const fetchImpl = getFetchImplementation(dependencies);
  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      `${config.baseUrl}/rest/v1/rpc/${functionName}`,
      {
        method: "POST",
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
      dependencies.timeoutMs ?? 8000,
    );
  } catch (error) {
    console.error("Public calendar database RPC failed", {
      functionName,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    throw new CalendarDatabaseError(
      "database_unavailable",
      "The public calendar database could not be reached.",
      503,
      { retryable: true },
    );
  }
  if (!response.ok) {
    console.error("Public calendar database RPC returned an error", {
      functionName,
      status: response.status,
    });
    throw new CalendarDatabaseError(
      "database_query_failed",
      "The public calendar database request failed.",
      response.status,
      {
        retryable: isRetryableStatus(response.status),
        retryAfter: retryAfterValue(response),
      },
    );
  }
  try {
    return await response.json();
  } catch {
    throw new CalendarDatabaseError(
      "database_response_invalid",
      "The public calendar database returned an invalid response.",
    );
  }
}
