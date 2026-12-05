import { jsonResponse } from "../functions/shared.mjs";
import { CalendarDatabaseError, selectCalendarRows } from "./database.mjs";
import { COUNTRY_CODES } from "./registry.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const OBSERVATION_TYPES = new Set([
  "actual",
  "consensus",
  "previous",
  "revised_previous",
  "economiclab_forecast",
]);
const EVENT_STATUSES = new Set([
  "scheduled",
  "released",
  "delayed",
  "cancelled",
  "postponed",
  "unknown",
]);
const IMPACTS = new Set(["low", "medium", "high", "unknown"]);
const MAX_LIMIT = 100;
const MAX_OFFSET = 1000000;
const DAY_MS = 86400000;
const PUBLIC_SOURCE_FIELDS = [
  "source_id",
  "dataset_id",
  "data_scope",
  "dataset_kind",
  "dataset_status",
  "operational",
  "last_success_at",
  "freshness_interval_seconds",
  "country_code",
  "country_name",
  "currency_code",
  "publisher",
  "source_role",
  "official_url",
  "access_method",
  "update_frequency_note",
  "rate_limit_note",
  "terms_url",
  "attribution_text",
  "permission_approved",
];

const CACHE = {
  registry: "public, max-age=300, s-maxage=900, stale-while-revalidate=300",
  events: "no-store",
  observations: "no-store",
  sources: "no-store",
  countries: "no-store",
  status: "no-store",
};

const COMMON_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function apiResponse(status, body, cacheControl = "no-store", headers = {}) {
  return jsonResponse(status, body, {
    ...COMMON_HEADERS,
    "Cache-Control": cacheControl,
    ...headers,
  });
}

function errorResponse(status, code, message) {
  return apiResponse(status, { error: { code, message } });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parsePagination(params) {
  const limitValue = params.get("limit");
  const offsetValue = params.get("offset");
  if (
    (limitValue !== null && !/^\d+$/.test(limitValue)) ||
    (offsetValue !== null && !/^\d+$/.test(offsetValue))
  ) {
    return null;
  }
  const limit = limitValue === null ? 50 : Number(limitValue);
  const offset = offsetValue === null ? 0 : Number(offsetValue);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LIMIT ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > MAX_OFFSET
  ) {
    return null;
  }
  return { limit, offset };
}

function validateDateRange(params) {
  const from = params.get("from");
  const to = params.get("to");
  if (
    (params.has("from") && !validDate(from)) ||
    (params.has("to") && !validDate(to))
  ) return false;
  if (from && to) {
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`);
    if (end < start || end - start > 366 * DAY_MS) return false;
  }
  return true;
}

function hasOnly(params, allowed) {
  const keys = [...params.keys()];
  return new Set(keys).size === keys.length && keys.every((key) => allowed.has(key));
}

function paginationResponse(rows, total, { limit, offset }) {
  return {
    data: rows,
    pagination: {
      limit,
      offset,
      total,
      nextOffset:
        rows.length === limit && (total === null || offset + rows.length < total)
          ? offset + rows.length
          : null,
      previousOffset: offset > 0 ? Math.max(0, offset - limit) : null,
    },
  };
}

function projectPublicSources(rows) {
  return rows.map((row) =>
    Object.fromEntries(PUBLIC_SOURCE_FIELDS.map((field) => [field, row[field]])),
  );
}

function cachePolicy(resource) {
  if (resource.includes("observation") || resource.includes("revision")) {
    return CACHE.observations;
  }
  if (resource.includes("event")) return CACHE.events;
  if (resource.includes("source")) return CACHE.sources;
  if (resource.includes("countr")) return CACHE.countries;
  return CACHE.registry;
}

function routeFor(pathname) {
  if (pathname === "/v1/calendar/events") return { name: "events" };
  if (pathname === "/v1/calendar/countries") return { name: "countries" };
  if (pathname === "/v1/calendar/sources") return { name: "sources" };
  if (pathname === "/v1/indicators") return { name: "indicators" };
  if (pathname === "/v1/status") return { name: "status" };

  let match = pathname.match(/^\/v1\/calendar\/events\/([^/]+)$/);
  if (match) return { name: "event", id: match[1] };
  match = pathname.match(/^\/v1\/indicators\/([^/]+)\/observations$/);
  if (match) return { name: "observations", id: match[1] };
  match = pathname.match(/^\/v1\/indicators\/([^/]+)\/revisions$/);
  if (match) return { name: "revisions", id: match[1] };
  match = pathname.match(/^\/v1\/indicators\/([^/]+)$/);
  if (match) return { name: "indicator", id: match[1] };
  return null;
}

function buildEventFilters(params) {
  const query = {
    select: "*",
    order: "scheduled_date.asc,event_id.asc",
  };
  const country = params.get("country");
  const currency = params.get("currency");
  const category = params.get("category");
  const impact = params.get("impact");
  const status = params.get("status");

  if (country) query.country_code = `eq.${country.toUpperCase()}`;
  if (currency) query.currency = `eq.${currency.toUpperCase()}`;
  if (category) query.category = `eq.${category}`;
  if (impact) query.impact = `eq.${impact}`;
  if (status) query.event_status = `eq.${status}`;
  const dateConditions = [];
  if (params.get("from")) {
    dateConditions.push(`scheduled_date.gte.${params.get("from")}`);
  }
  if (params.get("to")) {
    dateConditions.push(`scheduled_date.lte.${params.get("to")}`);
  }
  if (dateConditions.length) query.and = `(${dateConditions.join(",")})`;
  return query;
}

async function listResource(
  env,
  resource,
  params,
  filters,
  dependencies,
  projectRows = (rows) => rows,
) {
  const pagination = parsePagination(params);
  if (!pagination) {
    return errorResponse(400, "invalid_pagination", "Use limit 1–100 and a non-negative integer offset.");
  }
  const result = await selectCalendarRows(
    env,
    resource,
    {
      ...filters,
      limit: pagination.limit,
      offset: pagination.offset,
    },
    dependencies,
  );
  return apiResponse(
    200,
    {
      schemaVersion: "1.0",
      ...paginationResponse(projectRows(result.rows), result.total, pagination),
    },
    cachePolicy(resource),
  );
}

async function handleRoute(request, env, route, dependencies) {
  const url = new URL(request.url);
  const params = url.searchParams;

  switch (route.name) {
    case "events": {
      const allowed = new Set([
        "country", "currency", "from", "to", "category", "impact", "status", "limit", "offset",
      ]);
      if (!hasOnly(params, allowed)) {
        return errorResponse(400, "invalid_filter", "One or more event filters are not supported.");
      }
      if (
        (params.has("country") && !COUNTRY_CODES.has(params.get("country").toUpperCase())) ||
        (params.has("currency") && !/^[A-Za-z]{3}$/.test(params.get("currency"))) ||
        (params.has("category") && !CATEGORY.test(params.get("category"))) ||
        (params.has("impact") && !IMPACTS.has(params.get("impact"))) ||
        (params.has("status") && !EVENT_STATUSES.has(params.get("status"))) ||
        !validateDateRange(params)
      ) {
        return errorResponse(400, "invalid_filter", "An event filter has an invalid value.");
      }
      return listResource(
        env,
        "api_calendar_events",
        params,
        buildEventFilters(params),
        dependencies,
      );
    }
    case "countries":
      if (params.size) return errorResponse(400, "invalid_filter", "Country listing does not accept query parameters.");
      return listResource(
        env,
        "api_calendar_countries",
        new URLSearchParams("limit=100"),
        { select: "*", order: "country_code.asc", limit: 100, offset: 0 },
        dependencies,
      );
    case "sources":
      if (params.size) return errorResponse(400, "invalid_filter", "Source listing does not accept query parameters.");
      return listResource(
        env,
        "api_calendar_sources",
        new URLSearchParams("limit=100"),
        { select: "*", order: "source_id.asc", limit: 100, offset: 0 },
        dependencies,
        projectPublicSources,
      );
    case "indicators": {
      const allowed = new Set(["country", "currency", "category", "limit", "offset"]);
      if (!hasOnly(params, allowed)) {
        return errorResponse(400, "invalid_filter", "One or more indicator filters are not supported.");
      }
      const filters = { select: "*", order: "indicator_id.asc" };
      if (params.has("country")) {
        const country = params.get("country").toUpperCase();
        if (!COUNTRY_CODES.has(country)) return errorResponse(400, "invalid_filter", "Country code is not supported.");
        filters.country_code = `eq.${country}`;
      }
      if (params.has("currency")) {
        const currency = params.get("currency").toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) return errorResponse(400, "invalid_filter", "Currency must be a three-letter code.");
        filters.currency = `eq.${currency}`;
      }
      if (params.has("category")) {
        if (!CATEGORY.test(params.get("category"))) return errorResponse(400, "invalid_filter", "Indicator category is invalid.");
        filters.category = `eq.${params.get("category")}`;
      }
      return listResource(env, "api_calendar_indicators", params, filters, dependencies);
    }
    case "event":
    case "indicator": {
      if (params.size) return errorResponse(400, "invalid_filter", "Item lookup does not accept query parameters.");
      if (!UUID.test(route.id)) return errorResponse(400, "invalid_id", "The requested identifier must be a UUID.");
      const isEvent = route.name === "event";
      const resource = isEvent ? "api_calendar_events" : "api_calendar_indicators";
      const idColumn = isEvent ? "event_id" : "indicator_id";
      const result = await selectCalendarRows(
        env,
        resource,
        { select: "*", [idColumn]: `eq.${route.id}`, limit: 1 },
        dependencies,
      );
      if (!result.rows.length) return errorResponse(404, "not_found", "The requested item was not found.");
      return apiResponse(200, { schemaVersion: "1.0", data: result.rows[0] }, isEvent ? CACHE.events : CACHE.registry);
    }
    case "observations":
    case "revisions": {
      const allowed = new Set(["from", "to", "type", "limit", "offset"]);
      if (!hasOnly(params, allowed)) {
        return errorResponse(400, "invalid_filter", "One or more observation filters are not supported.");
      }
      if (!UUID.test(route.id)) return errorResponse(400, "invalid_id", "The indicator identifier must be a UUID.");
      if (!validateDateRange(params)) return errorResponse(400, "invalid_date_range", "Date range must be valid and no longer than 366 days.");
      if (params.has("type") && !OBSERVATION_TYPES.has(params.get("type"))) {
        return errorResponse(400, "invalid_observation_type", "Observation type is not supported.");
      }
      const isRevision = route.name === "revisions";
      const filters = {
        select: "*",
        indicator_id: `eq.${route.id}`,
        order: isRevision ? "revision_timestamp.desc" : "observation_date.desc",
      };
      if (params.has("type")) filters.observation_type = `eq.${params.get("type")}`;
      const dateConditions = [];
      if (params.has("from")) {
        dateConditions.push(`observation_date.gte.${params.get("from")}`);
      }
      if (params.has("to")) {
        dateConditions.push(`observation_date.lte.${params.get("to")}`);
      }
      if (dateConditions.length) filters.and = `(${dateConditions.join(",")})`;
      return listResource(
        env,
        isRevision ? "api_calendar_revisions" : "api_calendar_observations",
        params,
        filters,
        dependencies,
      );
    }
    case "status": {
      if (params.size) return errorResponse(400, "invalid_filter", "Status does not accept query parameters.");
      const result = await selectCalendarRows(
        env,
        "api_calendar_status",
        { select: "*", limit: 1 },
        dependencies,
      );
      return apiResponse(200, { schemaVersion: "1.0", data: result.rows[0] ?? null }, CACHE.status);
    }
    default:
      return errorResponse(404, "not_found", "The requested API resource was not found.");
  }
}

export async function handleCalendarApi(request, env = {}, dependencies = {}) {
  const url = new URL(request.url);
  if (url.pathname !== "/v1" && !url.pathname.startsWith("/v1/")) return null;
  if (request.method !== "GET") {
    return errorResponse(405, "method_not_allowed", "Use GET for EconomicLab Calendar API v1.");
  }

  const route = routeFor(url.pathname);
  if (!route) return errorResponse(404, "not_found", "The requested API resource was not found.");

  try {
    return await handleRoute(request, env, route, dependencies);
  } catch (error) {
    if (error instanceof CalendarDatabaseError) {
      return errorResponse(error.status, error.code, error.message);
    }
    console.error("EconomicLab Calendar API request failed", {
      path: url.pathname,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return errorResponse(500, "internal_error", "The API request could not be completed.");
  }
}
