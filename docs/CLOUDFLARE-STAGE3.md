# Cloudflare Worker data-function migration

The existing `economiclab-public-staging` Worker now dispatches the six
Netlify-compatible endpoint paths through ES modules in `worker/functions/`.
The original Netlify handlers and production hosting remain unchanged.

## Endpoints and upstreams

| Endpoint | Upstream and behavior | Response contract |
| --- | --- | --- |
| `/.netlify/functions/economic-calendar` | BEA release-date JSON and two ONS RSS feeds. Each request has an 8-second timeout; ONS feed failures and BEA failures are reported independently. | `schemaVersion`, `loadedAt`, `dataStatus`, `events`, `sources`, and `coverage`; official schedule events do not contain forecast values. Returns 503 only when all official sources are unavailable. |
| `/.netlify/functions/market-data` | Twelve Data `quote`, `price`, and `exchange_rate` endpoints. Forex quotes can fall back to price and exchange-rate results. | Direct quotes are one-element arrays; bulk quotes are arrays keyed by requested IDs. A 20-second isolate cache and existing cache headers are retained. Partial quote records expose `dataStatus` and null numeric values rather than zero. |
| `/.netlify/functions/cpi-data` | BLS Public Data API v2 POST. Accepts `seriesid`, `startyear`, and `endyear`; splits a ten-year span into two provider requests. | The original BLS JSON payload. Invalid input is 400 and provider failures are 502. |
| `/.netlify/functions/gdp-data` | FRED CSV observations; BEA RSS when `action` is `release-schedule`. | `{status:"REQUEST_SUCCEEDED",series:[{id,data:[{date,value}]}]}` or `{status:"REQUEST_SUCCEEDED",schedule:[...]}`. |
| `/.netlify/functions/pce-data` | FRED CSV observations. | The same `status` and `series` structure as GDP. |
| `/.netlify/functions/economy-data` | Aggregates GDP/FRED and CPI/BLS results by calling the Worker modules directly. Its rate and editorial content remains the existing static content. | Preserves `data`, `content`, `source`, and `updatedAt`; adds `dataStatus` to identify unavailable live indicators and static reference/editorial fields. |

FRED and BLS requests have 10-second per-request timeouts. Twelve Data has an
8-second per-request timeout and a 25-second bulk-request deadline. These bound
upstream waits that were previously unbounded in the Netlify handlers. GDP and
PCE preserve their all-or-nothing behavior when any requested FRED series
fails. FRED header-only CSV is treated as an empty dataset; malformed CSV
returns an endpoint error instead of being silently represented as empty data.
The calendar retains partial-source behavior.

The handlers retain the original CORS and cache headers where present. CPI's
15-minute cache header, calendar's 15-minute cache with stale-while-revalidate,
and market-data's short cache policy remain intact. GDP, PCE, and economy
responses do not add cache headers.

## Configuration and secrets

Required Cloudflare Worker secret:

- `TWELVEDATA_API_KEY` — Twelve Data key, available only to the Worker runtime.

Optional Cloudflare Worker secret:

- `BLS_REGISTRATION_KEY` — BLS API v2 registration key. The staging endpoint
  currently receives BLS's anonymous daily-threshold error; a registered key
  is needed to restore CPI access when that shared quota is exhausted.

Set either secret through Wrangler's interactive prompt; do not put it in
source, `wrangler.jsonc`, the static asset directory, or chat:

```powershell
npx --yes wrangler@4.171.0 secret put TWELVEDATA_API_KEY --name economiclab-public-staging
npx --yes wrangler@4.171.0 secret put BLS_REGISTRATION_KEY --name economiclab-public-staging
```

Optional Worker variables, which default to Twelve Data's standard endpoints:

- `TWELVEDATA_API_URL_QUOTE`
- `TWELVEDATA_API_URL_PRICE`
- `TWELVEDATA_API_URL_EXCHANGE_RATE`

Optional endpoint overrides can be configured as Wrangler `vars` for the
staging Worker. They are endpoint URLs, not secret values.

At implementation time, Wrangler reported no secrets bound to
`economiclab-public-staging`, and the local PowerShell process did not have the
Twelve Data key. The market-data endpoint therefore returns its explicit
configuration error until the key is set. The BLS registration key is also not
configured; staging CPI returns the provider's daily-threshold error until one
is set.

## Tests and deployment

Run the API compatibility tests and the existing staging asset/routing tests:

```powershell
npm run test:cf-functions
npm run test:cf-staging
```

Deploy only to the existing staging Worker:

```powershell
npm run cf:deploy:staging
```

The Worker name and Workers.dev settings remain in `wrangler.jsonc`. These
routes do not add a custom domain and do not alter Netlify, production DNS, or
`app.economiclab.co.za`.

## Provider and licensing notes

The handlers retrieve data from BEA, ONS, BLS, FRED, and Twelve Data. No
commercial redistribution rights are inferred from public access or an API
key. Before exposing any of these datasets through a paid API, document
display, redistribution, attribution, retention, and commercial-use rights
for each provider and dataset. Twelve Data is an external commercial provider;
its account plan and current terms must be reviewed before redistribution.
The existing economy endpoint also contains fixed rate values and editorial
content; `dataStatus` identifies these as static and does not present them as
live FRED/BLS observations.
