import { handleCpiData } from "./cpi-data.mjs";
import { handleEconomicCalendar } from "./economic-calendar.mjs";
import { handleEconomyData } from "./economy-data.mjs";
import { handleGdpData } from "./gdp-data.mjs";
import { handleMarketData } from "./market-data.mjs";
import { handlePceData } from "./pce-data.mjs";
import { handleCalendarApi } from "../calendar/api.mjs";

const endpointHandlers = new Map([
  ["/.netlify/functions/economic-calendar", handleEconomicCalendar],
  ["/.netlify/functions/market-data", handleMarketData],
  ["/.netlify/functions/cpi-data", handleCpiData],
  ["/.netlify/functions/gdp-data", handleGdpData],
  ["/.netlify/functions/pce-data", handlePceData],
  ["/.netlify/functions/economy-data", handleEconomyData],
]);

export function handleNetlifyFunction(request, env, dependencies) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/v1" || pathname.startsWith("/v1/")) {
    return handleCalendarApi(request, env, dependencies);
  }
  const handler = endpointHandlers.get(pathname);
  return handler ? handler(request, env, dependencies) : null;
}
