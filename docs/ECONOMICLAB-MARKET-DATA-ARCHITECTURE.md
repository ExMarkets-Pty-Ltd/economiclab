# EconomicLab Market-Data Architecture

**Audit date:** 2026-12-04  
**Scope:** Public website `economiclab.co.za` and its planned independent market-data and AI services. The authenticated application at `app.economiclab.co.za` is explicitly out of scope.

This is an audit and architecture recommendation only. No application files or infrastructure were changed as part of the audit. The report itself is the requested deliverable. The worktree already contained uncommitted Stage 3 changes before this report was created; those changes have been preserved.

## Executive summary

- The public site currently has a **quote-snapshot integration**, not an EconomicLab-owned real-time market-data platform. Production uses a Netlify Function backed by Twelve Data; the staging Worker has a corresponding ES-module endpoint. Neither stores market history or issues EconomicLab-owned OHLC candles.
- The site’s richer instrument charts are TradingView embeds. The homepage canvas draws a short line from quote snapshots as they are polled; it is not a historical candlestick chart.
- The current market-data path cannot yet provide the requested live experience: the staging Twelve Data key is not configured, the current quote response does not populate the detail page’s bid/ask fields, and the existing API has no candle endpoint.
- Biquote is the strongest free candidate for a **limited public-display evaluation**. Its published terms explicitly permit commercial display, including to paying users, but prohibit exposing or redistributing its raw quotes/OHLC through EconomicLab’s own public API. It also offers no SLA and says underlying third-party rights may limit its grant. It is therefore **not cleared for a commercial EconomicLab Data API**.
- The docs describe Biquote updates as event-driven ticks over a SignalR hub, not at a fixed per-symbol interval. The initial architecture audit did not measure a live stream. A later controlled validation measured EURUSD/GBPUSD delivery and found bursty gaps; see the [Biquote validation report](BIQUOTE-VALIDATION-REPORT.md).
- Recommended direction: define a provider-neutral, provenance-rich internal data contract; keep ingestion and AI inputs server-side; gate public rendering and any API redistribution by dataset-specific license rights; use Cloudflare Workers for stateless APIs, Durable Objects only where stateful coordination is justified, Queues for durable/batched writes, and R2 plus an independent public-site Postgres database for historical data and metadata.
- A no-cost, single-client Biquote SignalR validation has since been completed without changing staging. It does not establish production reliability or public-scale capacity. A more dependable always-on baseline is approximately **US$30/month** for Cloudflare Workers Paid and Supabase Pro, before any licensed market-data plan, usage overages, or AI-inference charges.

## 1. Existing architecture audit

### Hosting and request flow

| Area | Current state |
| --- | --- |
| Production | Public website and Netlify Functions remain on Netlify. The original Netlify handlers and `netlify.toml` are still present. |
| Staging | `wrangler.jsonc` names `economiclab-public-staging`, uses `worker/index.mjs`, and serves the allowlisted static assets directory. `worker/index.mjs` dispatches the six compatibility function routes before static routing. |
| Market-data production path | Browser calls `/.netlify/functions/market-data`; the Netlify handler calls Twelve Data `quote`, with `price` and `exchange_rate` fallbacks for FX. |
| Market-data staging path | The Worker module at `worker/functions/market-data.mjs` implements the same route and Twelve Data integration. The frontend continues to use the Netlify-compatible URL. |
| Persistence | No market-data database, durable tick store, or historical candle store was found. The active quote cache is in isolate memory and is not durable or shared across Worker isolates. |
| Background processing | No active market-data ingestion daemon, scheduled feed collector, Queue consumer, Durable Object, or Worker cron trigger was found in the current Wrangler configuration. |

The staging endpoint requires the Cloudflare secret `TWELVEDATA_API_KEY`. At the last Stage 3 verification, it was not configured; the staging market-data endpoint therefore returned an explicit configuration error. The BLS registration key was also absent, and the CPI endpoint encountered the BLS anonymous daily quota. These are configuration/provider-access limitations, not evidence that the site has a functioning live-feed service.

### Frontend and charts

- `assets/js/market-data.js` requests same-origin quote snapshots. It batches symbols in groups of up to eight, waits 60 seconds between batches, refreshes on a five-minute schedule, pauses while the tab is hidden, and backs off after failures.
- `assets/js/instrument-detail.js` requests one quote for a selected instrument and creates a TradingView Symbol Overview embed. The instrument page displays bid and ask fields, but the active normalized quote response does not supply these fields, so they remain unavailable.
- `assets/js/hero-dashboard.js` plots up to 50 points taken from polled quote snapshots. These are not provider-issued candles and should not be treated as a historical price series.
- `instrument.html` and `tradingview.html` load third-party TradingView widgets. No local charting package such as Lightweight Charts or Chart.js was found in the package manifest. TradingView’s chart data is not an ingestion interface for EconomicLab’s AI engine.
- `assets/js/economic-calendar.js` uses `localStorage` for calendar preferences, not market prices. No browser-side persistent market-history store was found.

### Existing data functions and integrations

| Function or module | Data source / current purpose | Market-platform relevance |
| --- | --- | --- |
| `netlify/functions/market-data.js` | Twelve Data quote/price/exchange-rate requests; normalizes to the frontend’s quote array. | Production quote proxy; no historical candles, provider bid/ask normalization, or persistent history. |
| `worker/functions/market-data.mjs` | Cloudflare-compatible implementation of the same Twelve Data quote contract. | Reusable route and response-compatibility starting point; provider-specific logic should move behind an adapter. |
| `worker/market-data.js` | Separate legacy Worker implementation. | Not selected by the current Wrangler entry point; do not assume it is active. |
| `api/market-data.js` | Legacy Vercel/CommonJS implementation using `@twelvedata/twelvedata-node`. | Not the active Netlify or Wrangler path. Treat as legacy until references and deployment history are deliberately resolved. |
| `worker/functions/economic-calendar.mjs` | BEA release-date JSON and ONS RSS schedules. | Produces schedule metadata; actual, consensus, previous, and revised-previous values are null, and no consensus source is integrated. |
| `worker/functions/cpi-data.mjs` | BLS Public Data API. | Official CPI series; BLS rate/quota behavior must be handled, and observations need publication/revision provenance for AI use. |
| `worker/functions/gdp-data.mjs`, `pce-data.mjs` | FRED CSV series; GDP also has a BEA RSS release-schedule branch. | Public macro series and schedules; current endpoints do not constitute a versioned economic-observation warehouse. |
| `worker/functions/economy-data.mjs` | Aggregates current GDP/CPI responses and includes static reference rates and editorial content. | The `dataStatus` field distinguishes static material, but the static rate values should not be treated as current structured observations by an AI engine. |

The project also retains the original Netlify functions and Vercel-era code. This is operationally understandable during migration, but creates a future risk of updating the wrong implementation. Keep the active production, staging, and legacy paths explicitly distinguished until a separately approved cleanup.

### Existing caches, timeouts, and response semantics

- The market-data functions keep a roughly 20-second in-memory quote cache and return short public cache headers (approximately 20 seconds for browsers and 60 seconds for shared caches). Isolate memory is opportunistic, not a shared cache or history.
- The market-data frontend polls every five minutes and uses exponential-style backoff up to a 30-minute interval after repeated errors. On error, it retains last-known display values and changes its disclosure; timestamp age is important to avoid representing those values as live.
- The calendar route caches for 15 minutes with stale-while-revalidate behavior. CPI also advertises a 15-minute cache with stale-while-revalidate. GDP, PCE, and economy responses do not currently add equivalent cache headers.
- The migrated market-data code adds bounded provider timeouts and a bulk-request deadline; calendar sources are handled independently so partial schedules can be returned. GDP/PCE retain all-or-nothing behavior for requested series.
- The public endpoints currently use permissive `Access-Control-Allow-Origin: *` headers where set. Same-origin browser paths do not require wildcard CORS; future private/internal service routes should not inherit it without a need.

## 2. Biquote assessment

The findings below are based on Biquote’s own documentation and Terms of Use, reviewed 2026-12-04. They are **vendor claims**, not an independently measured feed certification.

| Question | Finding |
| --- | --- |
| Live transport | The docs describe a SignalR hub at `https://biquote.io/hubs/tick`. Clients subscribe to symbols and receive `ReceiveTick` events as data arrives; `ReceiveCandle` events are offered for closed candles. This is a SignalR protocol endpoint, not a documented raw-WebSocket message protocol. |
| Bid/ask | Tick examples include bid and ask. The API also supplies mid, spread, source, timestamp/age and market-state fields. For FX/CFD symbols, the docs warn that `last` and volume may be zero; use bid/ask/mid and do not interpret zero volume as traded volume. |
| Update frequency / “real time” | Delivery is described as event-driven (“whenever” a subscribed symbol receives data), not a guaranteed fixed interval. No per-symbol cadence, source-to-client latency distribution, or SLA is published. A later controlled test measured EURUSD/GBPUSD; see the follow-up findings below. |
| Instrument coverage | The vendor describes a catalogue of roughly 1,700 instruments but only about 280 quoting at a given time. That is total instrument coverage, not 280 FX pairs. Availability varies; use the live catalogue and test the exact required currency pairs and symbol mappings. |
| Candles and history | Documented OHLC intervals are 1m, 5m, 15m, 30m, 1h, 4h and 1d. The docs describe rolling, bounded history (for example, up to 300 one-minute bars and 168 hourly bars), not a deep archival service. Candle prices are based on mid; volume may be zero while tick volume is provided. |
| One-second candles | No one-second OHLC interval is documented. It is technically possible to aggregate received ticks into one-second mid-price bars, but these would be EconomicLab-aggregated bars, only for observed ticks. Empty intervals must remain gaps; do not fabricate flat candles. This requires provider terms to allow the intended storage and downstream use. |
| Staleness and market state | The docs warn that closed markets can return last-known prices unless `allowStale=false`; `allowStale=false` can reject old data. Stale/closed status must be carried through to the UI and AI inputs, not hidden by a fresh HTTP response timestamp. |
| Rate and connection limits | The terms state a current REST limit of 15,000 requests/minute/IP and say the SignalR stream is not currently metered. No maximum concurrent connections, per-connection subscription cap, or guaranteed public-site fan-out capacity was identified. Limits can change and the provider may throttle. |
| Reliability | The Terms of Use provide the service “as is,” with no uptime SLA, support obligation, or advance notice of service changes. |
| Data provenance | Biquote describes aggregated third-party inputs including broker feeds, cryptocurrency/derivatives venues, dealer rates and historical sources. FX is OTC and there is no single consolidated exchange tape; the quotes must not be presented as an official benchmark or guaranteed tradable prices. |
| Commercial display | The posted terms expressly permit use in commercial products and displaying current/historical prices to users, including paying users, and permit product-specific caching/storage. Attribution is appreciated but not required. |
| Raw redistribution | The same terms expressly prohibit reselling or redistributing the raw feed, including exposing Biquote quotes or OHLC through EconomicLab’s own public API or offering bulk downloads. Derived analytics/signals are allowed only if they do not reproduce or substitute for the raw feed. |
| Source-rights caveat | Biquote says the data comes from third parties and its permission is only to the extent it can grant rights; original-source terms may also apply. The provider may alter/remove instruments or sources. |
| Unlimited public visitors | The published commercial-display grant has no stated per-seat cap, but there is no explicit guarantee of unlimited concurrent viewers or connections. The service can throttle/block and has no SLA. Treat large-scale public fan-out as unapproved until Biquote confirms capacity and rights in writing. |

**Conclusion:** Biquote has been tested for a narrowly scoped, single-client public-display evaluation. It can supply indicative bid/ask snapshots, but the measured cadence does not support a consistent real-time or one-second chart claim. Its terms do **not** permit an EconomicLab raw-data API or public raw WebSocket relay. Before any display pilot, confirm audience scale and upstream rights in writing. Do not select it as the sole AI or historical-data foundation.

### Follow-up live validation

The later [Biquote Live Market-Data Validation report](BIQUOTE-VALIDATION-REPORT.md) records two approximately 15-minute connections for EURUSD and GBPUSD, followed by a separate 60-second mid-price consistency check. It is a limited observation, not an uptime or market-wide certification.

- Both symbols returned positive, internally consistent bid/ask/mid values in the sample. No crossed quotes or mids outside the spread were observed.
- Average delivery was about 0.44 EURUSD and 0.33 GBPUSD ticks per second. The p95 receipt gaps were about 10.3 and 13.1 seconds; maximum gaps were about 44.0 and 38.8 seconds.
- Provider timestamps had one-second resolution. The p95 local receipt-minus-provider-time observations were about 6.3 and 9.3 seconds; these are event-age observations, not isolated network latency.
- One-second OHLC could be bucketed from received mid ticks, but most seconds in the observed windows had no tick. These are sparse observed-tick bars, not a continuous one-second series.
- A deliberate fresh connection and explicit resubscription restored both symbols. Automatic subscription recovery, replay of missed ticks, market closures, multiple sessions, and high-concurrency capacity were not established.

The validation report's recommendation is therefore narrower than the original architecture proposal: a temporary, clearly labeled snapshot display may be reconsidered only after written confirmation of rights and expected audience capacity. Do not implement a public relay, archive raw feed, replace Twelve Data, or use these measurements to promise “real-time” updates.

## 3. Free and free-tier provider comparison

| Provider | Technical fit for live FX | Free access | Public/commercial rights | Recommendation |
| --- | --- | --- | --- | --- |
| **Biquote** | Bid/ask event stream, live quote snapshots, and bounded OHLC history. No documented 1-second bars; tick-derived bars would be EconomicLab-generated. A controlled EURUSD/GBPUSD test found sparse one-second buckets and bursty gaps. | No key/signup; published free REST and SignalR access, subject to change and throttling. | Commercial display is explicitly permitted by posted terms; raw-feed redistribution via EconomicLab public API is prohibited. Upstream rights and capacity remain caveats. | **Validation completed.** Consider only a limited temporary snapshot display after written rights/capacity confirmation; not for a real-time/one-second claim or Data API. |
| **Twelve Data** | Existing integration; real-time FX and a WebSocket product are documented. Quotes and time series can fit the current stack, subject to plan credits and region-specific rights. | Basic is 8 API credits/minute, 800/day, with 8 trial WebSocket credits. | Business pricing says Basic is for evaluation, not commercial use. Venture begins at $149/month monthly ($124/month annual effective) and lists external display; non-US price data needs additional approval. Raw redistribution requires a separate agreement; Enterprise lists external distribution. | Keep as an integration reference and possible licensed supplier, but **do not use its free tier for public display or a paid API**. Obtain written coverage for FX region and rights. |
| **Alpha Vantage** | Useful for periodic historical/reference series; FX intraday is premium. The docs do not identify a live FX WebSocket suitable for this need. | Published standard free limit is 25 requests/day. | Commercial terms for external use are not established by the free tier; the vendor directs commercial users to sales for relevant premium data. | Not a candidate for live public FX quotes or high-frequency candles. Could be separately assessed for historical series after licensing confirmation. |

There is no reviewed free option that combines a guaranteed live FX feed, broad public distribution, deep history, high availability, and clear raw commercial redistribution rights. A “free API key” is not a redistribution license.

## 4. Recommended provider-independent architecture

Use an internal provider adapter boundary and a single canonical contract, but enforce rights at the dataset level. The public website, internal AI, and any future commercial API are distinct consumers with distinct license checks.

```text
Public browser
  ├─ Static pages and same-origin REST ──> Cloudflare Worker + edge cache
  └─ Public live chart/stream ───────────> licensed display path only

Licensed provider feeds
  └─ Provider adapter (Biquote / licensed alternatives)
       └─ Validate, timestamp, deduplicate, order and quality-mark
            ├─ Durable Object: current state / coordination / licensed fan-out
            ├─ Queue: batched durable writes and retry handling
            │    ├─ Supabase Postgres: catalog, provenance, recent candles,
            │    │  releases, revisions, analysis runs and signals
            │    └─ R2: partitioned long-term raw/derived history archive
            └─ Private feature/AI service: structured, source-qualified inputs
                 └─ versioned analysis and signal records

app.economiclab.co.za: separate product, database, credentials and deployment
```

The “licensed display path” is a hard gate. In particular, do not implement a public Worker endpoint or Worker WebSocket that relays Biquote raw quotes/candles unless a written agreement authorizes that form of distribution. A provider-neutral interface does not itself grant provider-neutral rights.

### Provider adapter and internal quote contract

Keep provider symbol mapping, API/WebSocket protocol, retry behavior, provider-specific data quirks and licensing metadata inside adapters. A canonical tick should include at least:

```json
{
  "schemaVersion": 1,
  "instrumentId": "EURUSD",
  "providerId": "provider-name",
  "providerSymbol": "provider-symbol",
  "quoteKind": "indicative",
  "bid": 1.0,
  "ask": 1.1,
  "mid": 1.05,
  "providerEventTime": "2026-12-04T12:00:00.000Z",
  "receivedAt": "2026-12-04T12:00:00.040Z",
  "providerSequence": null,
  "marketState": "open",
  "stale": false,
  "qualityFlags": [],
  "licenseDatasetId": "provider-dataset"
}
```

Use null for genuinely unavailable values. Do not turn missing FX volume into zero traded volume; keep provider `tickVolume` distinct from trade volume. Store provider event time separately from server receipt time and generated/updated time.

### Validation and candle construction

- Validate symbol allowlists, finite positive prices, timestamp plausibility, and bid/ask ordering. Flag questionable data instead of silently repairing it.
- Deduplicate on provider sequence/trade identity when available; otherwise use a bounded, documented fingerprint. Keep an out-of-order buffer/watermark and retain late events for audit without corrupting finalized bars.
- Track per-symbol staleness from observed feed cadence and provider state. A fresh API response containing an old provider quote remains stale.
- Reconnect with exponential backoff and jitter; heartbeat, resubscribe, request a current snapshot, and record any recovery gap. Do not claim gap-free history if the provider has no replay mechanism.
- Build one-second bars only from valid received ticks, with UTC boundaries and an explicit price basis (`mid`, `bid`, or `ask`). Derive 1m/5m/15m/1h/4h/1d bars from the canonical series where appropriate; retain provider-supplied bars as a distinct source.
- Do not insert synthetic no-tick bars, infer a trade volume from tick counts, or silently join bars from different providers. A provider switch is a provenance boundary.

### Cloudflare component roles

- **Workers:** same-origin API, request validation, response normalization and edge caching. Preserve existing compatibility routes until frontend migration is approved.
- **Durable Objects:** one stateful coordination point per provider/shard for current quotes, deduplication, aggregation state and any licensed live fan-out. Hibernatable browser WebSockets reduce idle connection duration, but a persistent outbound provider socket may keep its object active and incur duration costs. Prototype this before relying on it.
- **Queues:** decouple feed ingestion from persistence, retry transient writes, and route poison messages to a dead-letter queue. Batch ticks/bars; enqueueing every tick independently is likely to waste operations.
- **R2:** low-cost object archive for compressed, time-partitioned historical files and immutable snapshots. Batch into objects rather than rewriting a hot object per tick.
- **D1:** optional lightweight operational metadata/cache if useful; not the recommended primary relational history store for an expanding multi-provider data platform.
- **Supabase Postgres:** separate public-site database for instrument/provider catalogs, source/license records, economic observations/revisions, recent candle access, analysis metadata and signals. Use partitioning and retention; move bulk history to R2 as volume grows.

Cloudflare documents support WebSockets in Workers and hibernatable WebSockets in Durable Objects. A Biquote SignalR client, provider-origin connection lifecycle, reconnect behavior, and whether that connection can be sustained economically in a DO remain proof-of-concept items, not assumed facts.

## 5. Proposed database and provenance model

The future public-site database must be a **new, independent** database. Do not reuse, connect to, or share credentials with the authenticated application’s database.

Suggested logical tables / datasets:

| Dataset | Important attributes |
| --- | --- |
| `provider` / `provider_dataset` | Provider, endpoint/feed, market coverage, terms URL/version, reviewed date, permission class, attribution, retention, display rights, redistribution rights, owner/contact. |
| `instrument` / `provider_symbol` | Stable EconomicLab instrument ID, asset class, base/quote currencies, provider symbol, market/session metadata, effective dates. |
| `market_tick` | Provider and instrument IDs, bid/ask/mid, provider event time, received time, provider sequence, market state, quality flags, license/source reference. Initially hot-buffer in the ingestion layer; archive/batch rather than retain every tick indefinitely in Postgres. |
| `market_candle` | Instrument, timeframe, UTC open/end time, OHLC, price basis, source provider, `isFinal`, tick count, volume semantics, gap/quality flags, revision/source identifiers. |
| `economic_release` / `economic_observation` | Release identity, country, series, period, publication time, source, unit, value, revision number and retrieval time. Keep actual, consensus, previous, revised previous, and EconomicLab forecast as separate typed fields/records. |
| `analysis_run` / `signal` | Input snapshot IDs, provider/series provenance, feature and model versions, run status, output timestamp, expiry/invalidation, backtest lineage. |

Prefer append-only observations and revision records over overwriting published values. Attach a license record to each provider dataset and enforce it before exposing results through a public endpoint, paid API, archive download or AI output. Model EconomicLab forecasts in a separate namespace/type; never label them as third-party consensus.

For hot access, use Postgres range partitioning or an appropriate time-series extension only after confirming the chosen Supabase plan and extension support. Keep the authoritative long-term archive in versioned/partitioned R2 objects with checksums and manifest metadata. Avoid assuming that a free Supabase database can serve as an always-on high-frequency tick warehouse.

## 6. Economic-calendar and market-data ingestion

The current calendar function assembles official BEA/ONS schedules. It does not provide third-party consensus estimates or an actual/revised history. The data model should keep the existing schedule source separate from values obtained under separately licensed sources.

For market data:

1. Establish provider rights and an approved symbol universe before ingestion.
2. Connect one adapter to one approved provider; normalize each tick immediately and retain source/provider timestamps.
3. Validate/deduplicate/order events; update in-memory/DO latest state and mark stale/gapped symbols.
4. Aggregate received ticks into UTC one-second and higher intervals only where useful and permitted.
5. Send batched finalized records through a Queue to a persistence writer; archive immutable partitions in R2 and retain a bounded hot window in Postgres.
6. Publish only datasets whose terms permit the exact display/API channel. Use edge caching for public snapshots, not to conceal stale source timestamps.
7. Monitor per-symbol last event, receive lag, update-gap percentiles, spread, malformed/duplicate/out-of-order counts, reconnects, provider errors, queue lag, storage writes and dead-letter volume.

No source adapter should silently substitute a different provider. If failover is eventually added, record the provider transition and avoid joining candle continuity without an explicit source boundary.

## 7. AI analysis architecture

The AI engine should consume normalized, timestamped records and derived features from internal services—not scrape chart DOM, TradingView embeds, or browser display prices.

Suggested input layers:

- Provider-qualified quotes and candles with bid/ask/mid basis, event/receipt times, staleness and quality flags.
- Deterministically calculated RSI, MACD, moving averages, volatility, market structure and candle-pattern features, each carrying algorithm/version, input range and source snapshot IDs.
- Economic release observations with publication time, country/series/unit and revision history. Keep actual, consensus, previous, revised previous, and EconomicLab forecasts distinct.
- Optional central-bank decisions, yields, Dollar Index, and related instruments with their own provider and licensing provenance.

Use deterministic services for numeric indicators and historical joins. An AI model may interpret structured evidence and produce research text, but should not invent missing observations or be treated as the source of a price/indicator calculation. Keep AI credentials in server-side secrets/service bindings and keep the analysis service private from public browser access.

If future signals are approved, use a versioned record containing: instrument, direction, entry-zone bounds, stop, targets, timeframe, explicit risk/reward calculation, supporting evidence/source IDs, calibrated confidence, model/feature versions, created/expiry/invalidation timestamps, and later performance/backtest outcomes. Treat the record as research output; this architecture stage generates no actual trading signals.

## 8. Security, data integrity and operations

- Store provider and AI credentials only as Worker secrets or a dedicated secret manager; never in frontend assets, URLs, source maps or repository files. Biquote currently requires no API key.
- Validate public symbol/timeframe/range parameters against allowlists; cap symbols, history window, response size, subscription count and request frequency.
- For any live channel, validate Origin, enforce connection and per-IP limits, heartbeat and message-size limits, authenticate private feeds, and prevent clients subscribing to arbitrary upstream symbols.
- Use restrictive CORS for any cross-origin browser use. Same-origin website APIs can omit wildcard CORS.
- Keep provider data distinct from calculated/derived EconomicLab data. Include provider timestamp, source label, stale/closed/unavailable state and price basis in API/UI output.
- Use idempotent writes, checksums/manifests, immutable source records, bounded retries and dead-letter alerting. Do not convert an upstream outage into zeroes or cached data labeled live.
- Ensure provider failure, partial feed failure, missing secrets, bad payloads and stale values are visible in monitoring and user-facing status.
- Keep the public site's database, bindings, auth, CI secrets and deployment fully separate from `app.economiclab.co.za`.
- Maintain a provider/data-license registry and recheck terms before each new dataset or distribution channel. Vendor terms can change without notice.

## 9. Indicative costs and free-tier limits

Prices are public vendor rates reviewed on 2026-12-04, USD where applicable, and can change. They exclude taxes, data-exchange fees, support contracts and AI inference.

| Service | Relevant published allowance / cost | Architectural consequence |
| --- | --- | --- |
| Cloudflare Workers | Free: 100,000 dynamic requests/day and 10 ms CPU per invocation; static asset requests are free. Paid Standard starts at $5/month with 10M requests and 30M CPU-ms included; overages apply. | Enough for a small staging experiment; watch dynamic API/stream handshakes and CPU if public traffic grows. |
| Durable Objects | Free allowances include 100,000 requests/day and 13,000 GB-s/day; SQLite-backed storage has included read/write/storage quotas. Paid duration and storage are metered beyond included amounts. | An always-active 128 MiB object is roughly 10,800 GB-s/day (about 324,000 GB-s/month), so one persistent connection can consume most of the free daily duration allowance; multiple active shards can exceed it. Prototype memory, socket lifetime and hibernation behavior. |
| Cloudflare Queues | Free allowance: 10,000 operations/day. Paid includes 1M operations/month, then about $0.40 per million operations. A simple message typically consumes write/read/delete operations. | Queue every raw tick only after cost modeling. At 20 symbols and one tick/second each, about 51.8M messages/month or ~155.5M basic operations (~$62/month after the included million, before retries). Batching 1-minute bars is much cheaper: roughly $0.64/month at that same 20-symbol scale, subject to actual message sizes/retries. |
| Cloudflare R2 | Free tier includes 10 GB-month, 1M Class A and 10M Class B operations/month; standard storage beyond that is about $0.015/GB-month, with request charges and no egress fee. | A good low-cost archive if data is compacted into partitioned files; per-tick object writes are not appropriate. |
| Cloudflare D1 | Free tier includes 5M rows read/day, 100K rows written/day and 5 GB storage; paid quotas include monthly read/write allowances and metered overages. | Suitable for small metadata/operational records, not automatically the best primary high-frequency time-series store. |
| Supabase | Free: 500 MB database and 5 GB egress; free projects may pause after a week of inactivity. Pro starts at $25/month with more storage and a compute credit. | Free is suitable for a prototype, not an always-on ingestion guarantee. Budget at least $25/month for a dependable separate project before growth/overages. |
| Biquote | Posted free access; no SLA, terms may change, and raw public API redistribution is prohibited. | $0 provider price is not a guarantee of uptime, scale or Data API rights. |
| Twelve Data | Basic: 8 credits/minute, 800/day, 8 trial WebSocket credits; not licensed for commercial public use. Venture starts at $149/month monthly ($124 annual effective) and lists external display; redistribution requires separate agreement. | Do not use the free plan for EconomicLab public commercial display/API. FX may require additional regional approval; Enterprise distribution starts at higher/custom pricing. |
| Alpha Vantage | Free standard access is 25 requests/day; relevant intraday/live FX coverage is premium. | Too limited for a live multi-symbol public interface; commercial rights need vendor confirmation. |

**Initial cost estimate:** a bounded no-database staging test can be $0 incremental if existing Cloudflare free allowances are available and the intended Biquote use stays within its terms. A basic reliable always-on platform is approximately **$30/month** (Cloudflare Paid $5 + Supabase Pro $25), before the market-data license. One Biquote Durable Object with a persistent upstream socket may fit the published paid included duration, but multiple shards, high tick volume, per-tick queue writes, Postgres retention, egress, additional compute, provider licensing and AI inference can increase cost materially.

At 20 continuously active symbols, one-second aggregation can approach 1.7M bars/day (about 52M/month before market closures). That volume, indexes, backups and writes are a poor fit for a small free Postgres database. Store a bounded hot range in Postgres and batch/compress long history in R2; revisit dedicated analytical/time-series storage when actual symbol count, retention, query and AI workload are known.

## 10. Commercial licensing checklist

Apply the project’s permission categories per source **and per dataset**, not merely per provider:

| Status | Meaning | Required evidence before use |
| --- | --- | --- |
| **A. Commercial redistribution approved** | Contract explicitly permits the intended commercial API/data distribution, geography, user classes, derived formats, retention and display. | Executed agreement, exchange rights where applicable, attribution, fees, reporting/audit and termination/retention terms recorded. |
| **B. Display permitted, redistribution restricted** | Website/app display may be allowed, but raw data cannot be resold, exposed via a public API, bulk downloaded or sublicensed. | Terms version, display channels, caching limits, source credit, audience/concurrency, derived-output rules and written clarification for any backend relay. |
| **C. Permission or commercial license required** | No sufficient permission has been established for the planned use. | Do not integrate or publish until written permission/license covers website display, API output, paying users, storage, AI processing and derived outputs. |

Current audit disposition:

- **Biquote:** B for public product display under posted terms; C for raw feed redistribution through an EconomicLab API. Underlying-source rights and high-concurrency capacity remain unresolved.
- **Twelve Data Basic/free:** C for public commercial display/distribution. Business plans distinguish external display from external distribution; exact FX geography/exchange permission must be confirmed.
- **Alpha Vantage free:** C for public commercial display/API until sales/terms confirm the exact FX dataset and channel. Free quota does not establish redistribution permission.
- **BEA, ONS, BLS, FRED and other official sources:** verify each series’ reuse, attribution, revision, derived-data and commercial terms separately; public availability alone does not grant blanket redistribution rights.
- **TradingView embeds:** treat as third-party display widgets; do not use embed contents as a source feed or AI input.

For every dataset, document the terms URL and version/date, source owner, commercial-use status, web display, authenticated display, redistribution, caching/retention, attribution, geographic/exchange restrictions, maximum users/connections, derived analytics/AI permissions, fees, audit obligations and takedown/termination procedure.

## 11. Risk register

| Risk | Impact | Mitigation / gate |
| --- | --- | --- |
| Provider licensing conflicts with public API | Legal exposure and forced product removal; particularly relevant to Biquote raw relay. | Rights registry and written permission before API/WebSocket redistribution; separate display-only from redistribution-enabled datasets. |
| Indicative OTC quotes misrepresented as consolidated/tradable | Users and AI may infer false precision or execution quality. | Show provider, indicative status, bid/ask/mid basis, timestamp and stale state; never call it an official benchmark. |
| Variable tick cadence or stale closed-market quotes | “Live” UI and AI features can use old values. | Measure p50/p95 update gaps per symbol/session, alert on stale/gaps, use `allowStale=false` where appropriate, and never fabricate ticks. |
| No provider SLA or unannounced changes | Feed outages, schema breaks and symbol loss. | Adapter isolation, contract tests, health monitoring and a separately licensed fallback; do not silently splice providers. |
| Shallow OHLC history | Insufficient chart/backtest lookback. | Treat Biquote history as a bootstrap, not the historical archive; license a historical source or retain permitted data from the start. |
| Persistent WebSocket cost/limits | DO duration, connection caps or provider throttling can exceed free assumptions. | Measure a single-symbol DO prototype, monitor billable duration and concurrency; obtain provider limits in writing before fan-out. |
| High-frequency storage and queue costs | Writes, indexes and retention can grow quickly. | Aggregate/batch; set tiered retention; archive compressed partitions in R2; cost model from observed tick rates. |
| Cross-provider candle discontinuity | Indicators and AI backtests become invalid around source switches. | Preserve source identity on each tick/bar; label boundaries and exclude or normalize carefully. |
| Existing stale/multiple implementations | Changes can land in legacy Vercel/Worker files rather than active route. | Maintain an active-path map; do not delete legacy files until deployment and reference audit. |
| Economic data revisions and mixed semantics | Actual, consensus and revised previous can be confused. | Immutable release/vintage records and separate typed fields/source IDs; no EconomicLab forecast in consensus field. |
| Frontend endpoint and display semantics | Existing quote clients expect arrays and may label provider as Twelve Data; bid/ask is currently unavailable. | Preserve compatibility adapter initially; update labels/stale states deliberately and contract-test all clients. |
| Public endpoint abuse/CORS | Provider costs, denial of service or unintended access. | Allowlists, rate limits, request caps, controlled CORS, WebSocket Origin checks and private service bindings. |
| Authenticated app boundary | Accidental credential/database/deployment crossover. | Separate account bindings, secrets, database project, CI scopes and domains; no shared app data path. |

## 12. Staged implementation roadmap

1. **Rights and scope gate.** Obtain written answers from Biquote about upstream rights, public display, server-side ingestion, client fan-out, raw storage duration, AI use and expected concurrency. Confirm any Twelve Data commercial scope/regions. Freeze an initial symbol list and performance targets.
2. **Read-only provider validation.** The limited Biquote EURUSD/GBPUSD validation is complete; its measured scope and gaps are documented in [BIQUOTE-VALIDATION-REPORT.md](BIQUOTE-VALIDATION-REPORT.md). If a different provider is selected after the rights gate, run a separate staging-only validation against the same metrics before implementation. Do not expose a raw relay or change production.
3. **Canonical schema and adapter contract.** Define provider-independent tick/candle types, error/stale states, symbol mapping, licensing metadata and compatibility tests for the existing quote response.
4. **Ingestion and quality prototype.** Implement one provider adapter and bounded reconnect/recovery logic. Use a single stateful coordination object only if the Worker runtime proves suitable and affordable.
5. **Aggregation and persistence.** Generate observed-tick-only one-second bars and requested higher intervals; batch writes; add a separate public-site Postgres project and R2 archive only after schema, retention, backup and cost decisions. No connection to the app database.
6. **Authorized display/API routes.** Add normalized REST and, only if rights allow, live WebSocket routes with rate limits, per-symbol status, provenance, license checks and cache policy. Preserve existing Netlify-compatible route behavior until frontend migration is separately approved.
7. **Frontend and chart migration.** Replace sampled-snapshot chart presentation with genuine, source-labeled OHLC data only after API availability and licensing. Keep TradingView embeds as a fallback only if appropriate terms and UX remain clear.
8. **AI feature pipeline.** Build deterministic indicators and historical joins from stored normalized data; add macro event/revision joins; validate leakage, gaps and provider transitions.
9. **Research signal lifecycle.** Only after separate approval, implement versioned research signals, expiry, backtesting and performance tracking. No automated execution is included in this roadmap.
10. **Production readiness gate.** Load/chaos tests, provider and data-license review, security/rate-limit review, backup/restore test, cost forecast, monitoring and rollback runbook. Do not change production DNS/Netlify until separately approved.

## 13. Files expected in a future implementation

No code files were changed for this audit. The following is the concrete initial scope expected if the architecture is approved; it is not permission to change these files now.

### Existing files expected to be modified

| File | Expected reason |
| --- | --- |
| `wrangler.jsonc` | Add only approved bindings/migrations for Durable Objects, Queues and/or R2; keep Worker name and static assets configuration intact. |
| `worker/functions/index.mjs` | Route versioned quote/candle APIs and any explicitly licensed live endpoint. |
| `worker/functions/market-data.mjs` | Preserve the existing frontend-compatible contract while delegating provider work to adapters or serving normalized cached snapshots. |
| `worker/functions/shared.mjs` | Reuse/extend response, validation and timeout helpers only where needed. |
| `worker/index.mjs` | Modify only if the approved design requires a Worker-level WebSocket or service dispatch not handled by the function router. |
| `assets/js/market-data.js` | Replace/extend polling only after the new public-display route and licensing are approved; keep unavailable/stale states. |
| `assets/js/instrument-detail.js` | Consume normalized bid/ask/status fields and remove hard-coded provider labeling when the source changes. |
| `assets/js/hero-dashboard.js` | Stop presenting polled snapshots as a history-like chart when genuine chart data is introduced. |
| `test/cloudflare-functions.test.mjs` | Add adapter, schema, cache, source-status and compatibility tests. |
| `test/cloudflare-staging.test.mjs` | Add bounded smoke tests for approved public routes and status/content types. |
| `package.json` | Add a SignalR client or test dependency only if the Worker-compatible prototype proves it is required. |

### New files likely required

- `worker/market-data/schema.mjs` — canonical tick/candle schema and validation.
- `worker/market-data/providers/biquote.mjs` — isolated Biquote adapter only if a later decision clears rights, audience capacity, and the intended snapshot-display behavior.
- `worker/market-data/quality.mjs` and `worker/market-data/aggregation.mjs` — deduplication, quality flags, ordering and candle aggregation.
- `worker/durable-objects/market-data-hub.mjs` — stateful current-quote and licensed stream coordination, if the DO prototype passes.
- `worker/queues/market-data-writer.mjs` — batched persistence consumer, if Queues are selected.
- Focused tests for adapters, out-of-order/duplicate/stale ticks, reconnect gaps, candle boundaries and license-gated output.
- `supabase/migrations/*.sql` — only after the independent public-site Supabase project and schema have separate approval.
- R2 archive writer/manifest module and retention/restore documentation if R2 history is approved.

### Files intentionally not in the initial change list

Do not modify `app.economiclab.co.za`, its database or its settings. Keep `netlify.toml`, `netlify/functions/*`, `worker/market-data.js`, `api/market-data.js` and existing production configuration untouched during an initial staging prototype. The separate legacy implementations require a later usage/deployment audit before any cleanup. Existing `instrument.html`, `tradingview.html` and static branding need not change for the first provider-validation spike.

## 14. Next implementation task (approval required)

The proposed Biquote validation spike has been completed; see [BIQUOTE-VALIDATION-REPORT.md](BIQUOTE-VALIDATION-REPORT.md). **Do not begin a Biquote integration now.** The next recommended planning task is to compare commercially licensed market-data proposals against the required public display, historical storage, EconomicLab API, and AI-use rights, including Twelve Data's existing commercial options and other providers. Select a provider only after pricing, latency, coverage, redistribution terms, and service guarantees are documented. Any implementation or deployment still requires separate approval; production, Netlify, and `app.economiclab.co.za` remain out of scope.

## Sources reviewed

Provider documentation and terms were reviewed on 2026-12-04. Vendor documentation, pricing and terms may change.

- [Biquote documentation](https://biquote.io/docs/)
- [Biquote Terms of Use](https://biquote.io/terms.html)
- [Biquote homepage](https://biquote.io/)
- [Twelve Data business pricing and commercial-use details](https://twelvedata.com/pricing-business)
- [Twelve Data documentation](https://twelvedata.com/docs)
- [Alpha Vantage API documentation](https://www.alphavantage.co/documentation/)
- [Alpha Vantage premium pricing](https://www.alphavantage.co/premium/)
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare WebSockets](https://developers.cloudflare.com/workers/runtime-apis/websockets/)
- [Durable Objects WebSocket best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Cloudflare Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [Supabase pricing](https://supabase.com/pricing)
