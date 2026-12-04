import { fetchWithTimeout, getFetchImplementation, jsonResponse } from "./shared.mjs";

const DEFAULT_QUOTE_URL = "https://api.twelvedata.com/quote";
const DEFAULT_PRICE_URL = "https://api.twelvedata.com/price";
const DEFAULT_EXCHANGE_RATE_URL =
  "https://api.twelvedata.com/exchange_rate";
const SYMBOL_MAP_PREF = {
  EURUSD: ["EUR/USD", "EURUSD"],
  GBPUSD: ["GBP/USD", "GBPUSD"],
  AUDUSD: ["AUD/USD", "AUDUSD"],
  NZDUSD: ["NZD/USD", "NZDUSD"],
  USDJPY: ["USD/JPY", "USDJPY"],
  USDCHF: ["USD/CHF", "USDCHF"],
  USDCAD: ["USD/CAD", "USDCAD"],
  USDZAR: ["USD/ZAR", "USDZAR"],
  XAUUSD: ["XAU/USD", "XAUUSD"],
  USOIL: ["CL", "WTI", "OIL", "USOIL"],
  USDIndex: ["USDINDEX", "DXY", "USD"],
  BTCUSD: ["BTC/USD", "BTCUSD"],
};

const quoteCache = { value: {}, ttl: 20 * 1000 };

function now() {
  return Date.now();
}

function jsonHeaders(extra = {}) {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    ...extra,
  };
}

function successHeaders() {
  return jsonHeaders({
    "Cache-Control":
      "public, max-age=20, s-maxage=60, stale-while-revalidate=30",
  });
}

function resolveProviderSymbol(id) {
  const candidates = SYMBOL_MAP_PREF[id] || [id];
  return candidates[0] || "";
}

function normalizeMarketId(value) {
  if (value == null) return "";
  const compact = String(value).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!compact) return "";

  for (const [id, candidates] of Object.entries(SYMBOL_MAP_PREF)) {
    const known = [id, ...candidates].map((symbol) =>
      String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, ""),
    );
    if (known.includes(compact)) return id;
  }
  return compact;
}

function prettyName(id) {
  switch (id) {
    case "EURUSD":
      return "EUR/USD";
    case "GBPUSD":
      return "GBP/USD";
    case "AUDUSD":
      return "AUD/USD";
    case "NZDUSD":
      return "NZD/USD";
    case "USDJPY":
      return "USD/JPY";
    case "USDCHF":
      return "USD/CHF";
    case "USDCAD":
      return "USD/CAD";
    case "USDZAR":
      return "USD/ZAR";
    case "XAUUSD":
      return "Gold";
    case "USOIL":
      return "USOIL";
    case "USDIndex":
      return "USDIndex";
    case "BTCUSD":
      return "Bitcoin";
    default:
      return id;
  }
}

function normalizeTimestamp(record) {
  const value =
    record && (record.datetime != null ? record.datetime : record.timestamp);
  if (value == null || value === "") return null;

  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{10,13}$/.test(text)) {
    const numeric = Number(text);
    const date = new Date(text.length === 10 ? numeric * 1000 : numeric);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getNumericPrice(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getCurrentPriceFromRecord(record) {
  if (!record || typeof record !== "object") return null;
  const candidates = [
    record.price,
    record.rate,
    record.last,
    record.close,
    record.value,
    record.data && record.data.price,
    record.data && record.data.rate,
    record.data && record.data.last,
    record.data && record.data.close,
    record.data && record.data.value,
  ];

  for (const value of candidates) {
    const numeric = getNumericPrice(value);
    if (numeric != null) return numeric;
  }
  return null;
}

function normalizeQuoteRecord(id, providerSym, record) {
  if (!record) {
    return {
      id,
      symbol: providerSym,
      name: prettyName(id),
      price: null,
      previousClose: null,
      change: null,
      changePercent: null,
      marketStatus: "N/A",
      timestamp: null,
      dataStatus: "unavailable",
    };
  }
  const price = getCurrentPriceFromRecord(record);
  const previousClose =
    record.previous_close != null ? parseFloat(record.previous_close) : null;
  const change =
    price != null && previousClose != null
      ? price - previousClose
      : record.change != null
        ? parseFloat(record.change)
        : null;
  const changePercent =
    record.percent_change != null
      ? parseFloat(record.percent_change)
      : previousClose
        ? (change / previousClose) * 100
        : null;
  return {
    id,
    symbol: providerSym,
    name: prettyName(id),
    price: Number.isNaN(price) ? null : price,
    previousClose: Number.isNaN(previousClose) ? null : previousClose,
    change: Number.isNaN(change) ? null : change,
    changePercent: Number.isNaN(changePercent) ? null : changePercent,
    marketStatus:
      (record &&
        (record.status ||
          (record.is_market_open
            ? record.is_market_open
              ? "OPEN"
              : "CLOSED"
            : null))) ||
      "N/A",
    timestamp: normalizeTimestamp(record),
    dataStatus: price == null ? "unavailable" : "available",
  };
}

function getNestedValue(object, keys) {
  if (!object || typeof object !== "object") return null;
  for (const key of keys) {
    if (object[key] != null && object[key] !== "") return object[key];
  }
  return null;
}

function isForexSymbol(symbol) {
  return typeof symbol === "string" && /^[A-Z]{3}\/[A-Z]{3}$/.test(symbol.toUpperCase());
}

function coerceQuotePayload(payload) {
  if (!payload) return null;
  if (Array.isArray(payload)) return payload[0] || null;
  if (payload.data && typeof payload.data === "object") {
    return Array.isArray(payload.data) ? payload.data[0] || null : payload.data;
  }
  return payload;
}

async function fetchQuoteWithForexFallback(
  apiKey,
  symbol,
  env,
  fetchImpl,
  timeoutMs,
) {
  const quoteSymbol = String(symbol || "").trim();
  if (!quoteSymbol) return null;

  const quoteUrl =
    (env.TWELVEDATA_API_URL_QUOTE || DEFAULT_QUOTE_URL) +
    `?symbol=${encodeURIComponent(quoteSymbol)}&apikey=${encodeURIComponent(apiKey)}`;
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      quoteUrl,
      { headers: { Accept: "application/json" } },
      timeoutMs,
    );
    if (!response.ok) {
      console.warn("Twelve Data quote request failed", {
        status: response.status,
        symbol: quoteSymbol,
      });
      return null;
    }

    const payload = await response.json();
    const primary = coerceQuotePayload(payload);
    const primaryPrice = getNumericPrice(
      getNestedValue(primary, ["price", "last", "close", "rate"]),
    );
    if (primaryPrice != null) return primary;
    if (!isForexSymbol(quoteSymbol)) return primary;

    const fallbacks = [
      {
        endpoint: env.TWELVEDATA_API_URL_PRICE || DEFAULT_PRICE_URL,
        name: "price",
      },
      {
        endpoint:
          env.TWELVEDATA_API_URL_EXCHANGE_RATE || DEFAULT_EXCHANGE_RATE_URL,
        name: "exchange_rate",
      },
    ];

    for (const fallback of fallbacks) {
      const fallbackUrl =
        fallback.endpoint +
        `?symbol=${encodeURIComponent(quoteSymbol)}&apikey=${encodeURIComponent(apiKey)}`;
      try {
        const fallbackResponse = await fetchWithTimeout(
          fetchImpl,
          fallbackUrl,
          { headers: { Accept: "application/json" } },
          timeoutMs,
        );
        if (!fallbackResponse.ok) {
          console.warn("Twelve Data forex fallback failed", {
            endpoint: fallback.name,
            status: fallbackResponse.status,
            symbol: quoteSymbol,
          });
          continue;
        }

        const fallbackPayload = await fallbackResponse.json();
        const fallbackRaw = coerceQuotePayload(fallbackPayload);
        const fallbackPrice = getCurrentPriceFromRecord(fallbackRaw);
        if (fallbackPrice != null) {
          return {
            ...(fallbackRaw || {}),
            price: fallbackPrice,
            previous_close:
              getNestedValue(fallbackRaw, [
                "previous_close",
                "previousClose",
                "close",
              ]) ??
              getNestedValue(primary, [
                "previous_close",
                "previousClose",
                "close",
              ]) ??
              null,
            datetime:
              getNestedValue(fallbackRaw, ["datetime", "timestamp", "date"]) ??
              getNestedValue(primary, ["datetime", "timestamp", "date"]) ??
              null,
            status:
              getNestedValue(fallbackRaw, ["status"]) ??
              getNestedValue(primary, ["status"]) ??
              "OPEN",
          };
        }
      } catch (error) {
        console.warn("Twelve Data forex fallback error", {
          symbol: quoteSymbol,
          message:
            error && error.message
              ? String(error.message).slice(0, 200)
              : "unknown error",
        });
      }
    }

    return primary;
  } catch (error) {
    console.warn("Twelve Data quote request error", {
      symbol: quoteSymbol,
      message:
        error && error.message
          ? String(error.message).slice(0, 200)
          : "unknown error",
    });
    return null;
  }
}

export function resetMarketDataCache() {
  quoteCache.value = {};
}

export async function handleMarketData(
  request,
  env = {},
  dependencies = {},
) {
  const apiKey = env.TWELVEDATA_API_KEY;
  if (!apiKey) {
    return jsonResponse(
      500,
      {
        error:
          "Twelve Data API key not configured (TWELVEDATA_API_KEY)",
      },
      jsonHeaders(),
    );
  }

  const url = new URL(request.url);
  const directSymbol = (url.searchParams.get("symbol") || "").trim();
  const isDirectQuoteRequest =
    !!directSymbol &&
    (directSymbol.includes("/") || !!normalizeMarketId(directSymbol));
  const fetchImpl = getFetchImplementation(dependencies);
  const timeoutMs = dependencies.timeoutMs ?? 8000;

  if (isDirectQuoteRequest) {
    const id = normalizeMarketId(directSymbol) || directSymbol.toUpperCase();
    const providerSym = directSymbol.includes("/")
      ? directSymbol
      : resolveProviderSymbol(id);

    try {
      const raw = await fetchQuoteWithForexFallback(
        apiKey,
        providerSym,
        env,
        fetchImpl,
        timeoutMs,
      );
      if (!raw || (raw && raw.code)) {
        return jsonResponse(
          404,
          { error: "No quote available for the requested symbol." },
          jsonHeaders(),
        );
      }
      return jsonResponse(
        200,
        [normalizeQuoteRecord(id, providerSym, raw)],
        successHeaders(),
      );
    } catch (error) {
      console.error("market-data direct quote error", error);
      return jsonResponse(
        502,
        { error: "Market data quote request failed." },
        jsonHeaders(),
      );
    }
  }

  const symbolsParam = url.searchParams.get("symbols") || "";
  const ids = symbolsParam
    ? symbolsParam
        .split(",")
        .map((symbol) => normalizeMarketId(symbol) || symbol.trim().toUpperCase())
    : Object.keys(SYMBOL_MAP_PREF);

  const providerSymbols = [];
  const idToProvider = {};
  for (const id of ids) {
    const providerSym = resolveProviderSymbol(id);
    if (providerSym) {
      providerSymbols.push(providerSym);
      idToProvider[id] = providerSym;
    }
  }

  const cacheKey = providerSymbols.join(",");
  const cached = quoteCache.value[cacheKey];
  if (cached && now() - cached.ts < quoteCache.ttl) {
    return jsonResponse(
      200,
      ids.map((id) =>
        normalizeQuoteRecord(
          id,
          idToProvider[id],
          cached.data[idToProvider[id]] || cached.data[id],
        ),
      ),
      successHeaders(),
    );
  }

  try {
    const rawMap = {};
    let successfulQuotes = 0;
    const deadline = Date.now() + (dependencies.totalTimeoutMs ?? 25000);
    for (const providerSym of providerSymbols) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      const quoteRecord = await fetchQuoteWithForexFallback(
        apiKey,
        providerSym,
        env,
        fetchImpl,
        Math.min(timeoutMs, remainingMs),
      );
      if (quoteRecord) {
        rawMap[providerSym] = quoteRecord;
        successfulQuotes += 1;
      }
    }

    if (!successfulQuotes) {
      return jsonResponse(
        502,
        { error: "Market data provider returned no usable quotes." },
        jsonHeaders(),
      );
    }

    quoteCache.value[cacheKey] = { data: rawMap, ts: now() };
    return jsonResponse(
      200,
      ids.map((id) =>
        normalizeQuoteRecord(
          id,
          idToProvider[id],
          rawMap[idToProvider[id]] || rawMap[id],
        ),
      ),
      successHeaders(),
    );
  } catch (error) {
    console.error("market-data error", error);
    return jsonResponse(
      500,
      { error: "Market data provider request failed." },
      jsonHeaders(),
    );
  }
}
