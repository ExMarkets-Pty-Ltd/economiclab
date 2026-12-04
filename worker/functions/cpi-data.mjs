import { fetchBlsRange, mergeBlsPayloads } from "./series-data.mjs";
import {
  getFetchImplementation,
  jsonResponse,
  readJsonBody,
} from "./shared.mjs";

const YEAR_PATTERN = /^\d{4}$/;
const CACHE_CONTROL = "public, max-age=900, stale-while-revalidate=3600";
const FETCH_TIMEOUT_MS = 10000;

function response(statusCode, body) {
  return jsonResponse(statusCode, body, {
    "Cache-Control": CACHE_CONTROL,
    "Access-Control-Allow-Origin": "*",
  });
}

export async function handleCpiData(request, env = {}, dependencies = {}) {
  if (request.method !== "POST") {
    return response(405, { error: "Use POST for CPI series requests." });
  }

  let body;
  try {
    body = await readJsonBody(request);
  } catch {
    return response(400, {
      error: "The CPI series request must contain valid JSON.",
    });
  }

  const seriesid = Array.isArray(body.seriesid) ? body.seriesid : [];
  if (
    !seriesid.length ||
    seriesid.length > 50 ||
    seriesid.some(
      (id) => typeof id !== "string" || !/^[A-Z0-9]{2,20}$/.test(id),
    )
  ) {
    return response(400, { error: "A valid BLS series list is required." });
  }

  const currentYear = new Date().getUTCFullYear();
  const startyear =
    body.startyear === undefined ? currentYear - 10 : String(body.startyear);
  const endyear =
    body.endyear === undefined ? currentYear : String(body.endyear);
  if (
    !YEAR_PATTERN.test(startyear) ||
    !YEAR_PATTERN.test(endyear) ||
    Number(startyear) > Number(endyear) ||
    Number(endyear) > currentYear ||
    Number(endyear) - Number(startyear) > 10
  ) {
    return response(400, {
      error: "The requested BLS date range must be valid and no longer than 10 years.",
    });
  }

  try {
    const fetchImpl = getFetchImplementation(dependencies);
    const timeoutMs = dependencies.timeoutMs ?? FETCH_TIMEOUT_MS;
    const registrationKey = env.BLS_REGISTRATION_KEY;
    const spansMoreThanTenCalendarYears =
      Number(endyear) - Number(startyear) === 10;
    const ranges = spansMoreThanTenCalendarYears
      ? [[startyear, String(Number(endyear) - 1)], [endyear, endyear]]
      : [[startyear, endyear]];
    const payloads = await Promise.all(
      ranges.map((range) =>
        fetchBlsRange(
          seriesid,
          range[0],
          range[1],
          fetchImpl,
          timeoutMs,
          registrationKey,
        ),
      ),
    );
    return response(200, mergeBlsPayloads(payloads));
  } catch (error) {
    console.error("BLS CPI request failed", error);
    return response(502, { error: "BLS CPI data could not be retrieved." });
  }
}
