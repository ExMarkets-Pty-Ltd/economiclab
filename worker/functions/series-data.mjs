import { fetchWithTimeout } from "./shared.mjs";

const BLS_ENDPOINT = "https://api.bls.gov/publicAPI/v2/timeseries/data/";
const FRED_BASE = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=";

export function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (!lines.length) throw new Error("FRED returned malformed CSV.");

  const headers = lines[0].replace(/^\uFEFF/, "").split(",");
  if (headers[0] !== "observation_date" || !headers[1]) {
    throw new Error("FRED returned malformed CSV.");
  }
  if (lines.length === 1) return [];

  return lines
    .slice(1)
    .map((line) => {
      const values = line.split(",");
      if (values.length !== headers.length) {
        throw new Error("FRED returned malformed CSV.");
      }
      const row = {};
      headers.forEach((header, index) => {
        row[header] = values[index] || "";
      });
      return row;
    })
    .filter((row) => row.observation_date && row[headers[1]])
    .map((row) => ({
      date: row.observation_date,
      value: Number(row[headers[1]]),
    }))
    .filter((row) => Number.isFinite(row.value));
}

export async function fetchFredSeries(
  seriesId,
  fetchImpl,
  timeoutMs = 10000,
) {
  const response = await fetchWithTimeout(
    fetchImpl,
    FRED_BASE + encodeURIComponent(seriesId),
    { headers: { Accept: "text/csv" } },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error("FRED request failed for " + seriesId);
  }

  return { id: seriesId, data: parseCsv(await response.text()) };
}

export async function fetchBlsRange(
  seriesid,
  startyear,
  endyear,
  fetchImpl,
  timeoutMs = 10000,
  registrationKey,
) {
  const body = { seriesid, startyear, endyear };
  if (registrationKey) body.registrationkey = registrationKey;
  const response = await fetchWithTimeout(
    fetchImpl,
    BLS_ENDPOINT,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error("BLS CPI API returned HTTP " + response.status);
  }

  const payload = await response.json();
  if (payload.status !== "REQUEST_SUCCEEDED") {
    throw new Error(
      "BLS CPI API request failed: " +
        (payload.message || payload.status),
    );
  }
  return payload;
}

export function mergeBlsPayloads(payloads) {
  const mergedPayload = payloads[0];
  if (payloads.length === 1) return mergedPayload;

  const seriesById = new Map();
  payloads.forEach((payload) => {
    ((payload.Results && payload.Results.series) || []).forEach((series) => {
      const current = seriesById.get(series.seriesID);
      if (current) {
        current.data = current.data.concat(series.data || []);
      } else {
        seriesById.set(series.seriesID, {
          ...series,
          data: (series.data || []).slice(),
        });
      }
    });
  });

  mergedPayload.Results.series = Array.from(seriesById.values()).map(
    (series) => ({
      ...series,
      data: series.data.sort(
        (a, b) =>
          Number(b.year) - Number(a.year) ||
          String(b.period).localeCompare(String(a.period)),
      ),
    }),
  );
  return mergedPayload;
}
