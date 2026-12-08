# EconomicLab Independent Economic Calendar API

**Review date:** 2026-12-05

**Scope:** Public EconomicLab website only. The calendar database and API are separate from `app.economiclab.co.za`. This document describes the API foundation and official-source research. No database was provisioned, migration applied, paid service purchased, or deployment performed.

## Status and boundaries

The versioned Worker API foundation is implemented at `/v1`. It has no database configured in this repository or environment, so requests return an explicit `503 database_not_configured`; it does not pretend that empty data is a successful live calendar. The migration is prepared but unapplied.

The ten economies and 26 official agency/portal records are registered. Connector lifecycle is tracked per dataset as `registered`, `implemented`, `live_tested`, `operational`, or `disabled`; the BEA release-schedule dataset is `implemented`, but has not been live-tested or made operational. The remaining source rows are registry-only placeholders, not approved ingestion scopes. Every current dataset license is class C and lacks approved API redistribution rights, so all ingestion remains blocked. Unit fixtures never count as live tests. No EconomicLab forecast or market-consensus data is populated.

The existing `/.netlify/functions/economic-calendar` and the existing Twelve Data functions have not been replaced. The new `/v1` routes do not forward or proxy a third-party calendar.

## Existing implementation context

The existing staging calendar function still uses the BEA release-date JSON and two ONS RSS feeds. The prior staging audit observed 62 BEA schedule entries and unavailable ONS feeds. It did not contain published actuals, consensus, previous or revised-previous values, or historical revisions. That endpoint remains a compatibility implementation and is not the independent database API.

The new API does not claim global operational coverage: no live source connector was run as part of this implementation. The BEA adapter has fixture coverage only and is license-gated.

## Official-source registry

The source registry is seeded by the unapplied migration and represented in `worker/calendar/registry.mjs`. “Not verified” means no reliable limit/cadence was established in the official material reviewed; it is not permission or an unlimited quota. Registry inclusion does not establish operational coverage or grant reuse rights.

| Economy | Official source / access method | Authentication and update/limit notes | Reuse status and implementation notes |
|---|---|---|---|
| US | [FRED/ALFRED](https://fred.stlouisfed.org/docs/api/fred/) REST API; observations, releases and vintage dates | A registered 32-character API key is required. Frequency and vintage availability are series-specific; a general quota was not established. | **C / review required.** FRED warns that third-party series can have separate rights. Review each series and the FRED terms before storage/display/API use. |
| US | [BEA](https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf) REST API plus the [official release schedule](https://apps.bea.gov/API/signup/release_dates.json) | BEA API data requires a 36-character UserID. Release and dataset cadence vary; general rate limit not verified. | **C / review required.** The current schedule adapter preserves date/time precision and leaves actual, consensus, previous and revised values null. |
| US | [BLS](https://www.bls.gov/developers/) REST API and official release calendar | API v2 registration/key applies to higher-volume use; exact current entitlement, quotas and series cadence require verification. | **C / review required.** Dataset terms and third-party notices must be checked. |
| US | [Census Bureau](https://www.census.gov/data/developers/guidance/api-user-guide.html) REST API | API key required for higher-volume requests; unkeyed access is limited. Dataset update schedule and quotas vary. | **C / review required.** Verify data-specific terms, attribution and retention rights. |
| US | [Federal Reserve](https://www.federalreserve.gov/data.htm) downloads, FOMC pages and [meeting calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) | No general-purpose API was verified; release-specific downloads and dates. | **C / unresolved.** Use supported downloads only; no web scraping fallback. |
| Euro area | [Eurostat API](https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-getting-started), REST/SDMX | Public API access was documented without a key. Datasets refresh on their own schedules; Eurostat database refreshes twice daily. General rate limit was not verified. Historical vintage retention is limited: the database exposes the latest version, not complete historical vintages. | **C / review required.** API availability does not establish redistribution permission for every dataset. |
| Euro area | [ECB Data API](https://data-api.ecb.europa.eu/service/), SDMX REST | Public endpoint and no key in reviewed examples. Series-specific cadence; rate limit not verified. | **C / conditional.** ECB reuse terms require accurate attribution and include a notice condition for information in paid material. Confirm the exact dataset and intended API rights. |
| UK | [ONS API](https://developer.ons.gov.uk/) and [release-calendar RSS](https://www.ons.gov.uk/releasecalendar) | Beta REST API; no key documented. Update cadence is dataset-specific; quota not verified. Editions/versions can preserve revisions. | **C / review required.** Verify current ONS licence and dataset exceptions; beta status is a reliability risk. |
| UK | [Bank of England database](https://www.bankofengland.co.uk/boeapps/database/) and downloadable tables | No general API verified. Official database indicates a regular daily update; individual series differ. | **C / conditional.** Terms require attribution and paid-content disclosure that data is freely available from the Bank; check third-party content. |
| Japan | [e-Stat API](https://www.e-stat.go.jp/api/api/index.php/en/api-info/api-guide) | Account registration and application ID required. Official FAQ states no current request-frequency limit; that may change. | **C / conditional.** Commercial use is subject to e-Stat terms and visible credit; source data is not government-guaranteed. This is the preferred API route for Bureau datasets where available. |
| Japan | [Statistics Bureau of Japan](https://www.stat.go.jp/english/data/) | Official publications; use e-Stat for API access where available. Release-specific cadence. | **C / review required.** Check the e-Stat terms and any dataset-level conditions. |
| Japan | [Cabinet Office / ESRI National Accounts](https://www.esri.cao.go.jp/en/sna/menu.html) | Official publication/download pages were found; public API not verified. | **C / unresolved.** Do not scrape as fallback; confirm supported download and reuse terms. |
| Japan | [Bank of Japan statistics](https://www.boj.or.jp/en/statistics/) | Statistics pages, RSS and time-series search; general API not verified. | **C / unresolved.** Confirm supported machine-readable access and commercial rights. |
| China | [National Bureau of Statistics releases](https://www.stats.gov.cn/english/PressRelease/) | Official release calendar/publications were reachable; public API and quotas not verified. | **C / unresolved.** No scraping until permission or supported access is established. |
| China | [People's Bank of China](https://www.pbc.gov.cn/en/) | Official pages/publications; no public API or limit documentation verified. | **C / unresolved.** Confirm machine-readable access and reuse terms. |
| Canada | [Statistics Canada Web Data Service](https://www.statcan.gc.ca/en/developers/wds/user-guide) and SDMX | Public access in the reviewed WDS guide; changed-series lists are available on business days. General quota not verified. | **C / conditional.** Open Government Licence—Canada permits commercial reuse/value-added products subject to attribution and restrictions. Revalidate each dataset and current licence before marking approved. |
| Canada | [Bank of Canada Valet](https://www.bankofcanada.ca/valet/docs) REST API | Public endpoint; no key indicated in the observed response. A daily business series returned on an official endpoint; no general request limit verified. | **C / conditional.** Terms require attribution and paid-content disclosure that data is freely available from the Bank. Check series exclusions. |
| Australia | [ABS Data API](https://www.abs.gov.au/statistics/application-programming-interfaces-apis) | Official machine-to-machine API landing page exists. Current authentication, quotas and dataset update cadence need verification. | **C / unresolved.** Review terms and dataset-specific redistribution rights before ingestion. |
| Australia | [Reserve Bank of Australia statistics](https://www.rba.gov.au/statistics/) | Official downloadable tables; general API not verified. Tables may be revised or withdrawn. | **C / unresolved.** Confirm reuse and historical-retention rights. |
| New Zealand | [Stats NZ](https://www.stats.govt.nz/) CSV/download hub | No API verified; frequency is dataset-specific; no quota applicable/verified. | **C / unresolved.** Website terms were located, but commercial redistribution rights for each data product need confirmation. |
| New Zealand | [Reserve Bank of New Zealand statistics](https://www.rbnz.govt.nz/statistics) | Official statistics pages; no public API verified. The site could not be fully inspected in this research pass. | **C / unresolved.** No scraping or permissions are assumed. |
| Switzerland | [Swiss FSO PxWeb API](https://www.pxweb.bfs.admin.ch/api/v1/en) | Public catalogue endpoint responded; dataset cadence and request limits were not verified. | **C / unresolved.** Confirm the applicable Swiss federal data licence and data-specific terms. |
| Switzerland | [Swiss National Bank data portal](https://data.snb.ch/en) | Portal is available; API documentation, authentication, cadence and quotas were not verified. | **C / unresolved.** Confirm supported programmatic access and commercial rights. |
| South Africa | [Statistics South Africa](https://www.statssa.gov.za/) | Official publication/download portal; no public API verified. Access barriers prevented reliable inspection of data terms and quotas. | **C / unresolved.** Do not scrape or redistribute until confirmed with the agency. |
| South Africa | [South African Reserve Bank statistics](https://www.resbank.co.za/en/home/what-we-do/statistics) | Official statistics pages/downloads; no public API verified. Cadence varies by series. | **C / unresolved.** Confirm API capability and commercial reuse before use. |
| South Africa | [National Treasury](https://www.treasury.gov.za/) | Official publications; no public API verified. Publication-specific cadence. | **C / unresolved.** Confirm supported access and reuse terms. |

### Provider and rights conclusions

- Official agencies are the primary source for schedules and actual releases. They generally do not publish a market consensus estimate.
- FRED/ALFRED can help discover and retain series vintages, but its API key is not a blanket right to redistribute source series.
- Eurostat, e-Stat, Statistics Canada, ECB and Bank of Canada provide useful official machine-readable access, but dataset rights, attribution, retention, and API redistribution must be evaluated separately.
- For China and some other agency portals, a documented API or licence was not verified. The connector remains unimplemented; do not substitute scraping.
- No source has been approved for paid API redistribution. Every source is classified **C** in the migration until all rights are confirmed; some sources have conditional public-display terms, but API redistribution remains unresolved for every source. There are currently no A or B source approvals.
- No commercial consensus provider is integrated. Adding one requires a new provider/data-product registry record and written rights for display, storage and API redistribution. EconomicLab forecasts remain a distinct observation type and cannot be returned as `consensus`.
- The permission classes are dataset-scoped: **A** is verified commercial redistribution approval and is required for `/v1`; **B** may permit website display while explicitly prohibiting API redistribution; **C** remains blocked pending permission. A display-only dataset is not exposed by the public JSON API. API approval does not imply AI/model-training permission.

## Canonical data and provenance model

The migration separates stable entities from source observations and immutable versions:

- `calendar_countries`: initial 10 economies and display timezone.
- `calendar_sources` and `calendar_source_datasets`: distinguish official publishers from exact, individually registered data scopes. Connector lifecycle, endpoint, freshness, and event-metadata authority are dataset-specific.
- `calendar_source_licenses`: one current permission record per dataset, with separate storage, public-display, API-redistribution and AI-use permissions; terms/evidence URLs, private evidence notes, attribution, verification identity/date, review/expiry dates, and revocation fields. Approval requires verifiable evidence; revocations are audited and immediately invalidate API permission checks.
- `calendar_indicators` and `calendar_indicator_sources`: canonical series IDs linked to exact provider datasets and observation roles (official, consensus, or EconomicLab forecast).
- `calendar_events`: stable EconomicLab event UUID and canonical key, country, optional indicator, name, category, impact, and the dataset that supplied canonical metadata.
- `calendar_event_source_identities`: exact dataset/source-event identity mapping. A composite foreign key prevents a schedule or source record from claiming another dataset's source/event identity.
- `calendar_event_source_records`: source payload and normalized payload with retrieval time, run ID and hash.
- `calendar_event_schedules`: append-only schedule versions; preserves source date/time text, timezone/offset, UTC timestamp only when resolvable, time precision, source link, publication time and status.
- `calendar_observations`: immutable actual, consensus, previous, revised-previous and EconomicLab forecast observations. Each row has a required composite foreign key to an ingestion run with the same run, dataset and source IDs. Numeric values are allowed only for `reported` status; all non-reported statuses require a null value.
- `calendar_observation_revisions`: links superseded and revised observations and validates identical event, indicator, dataset/source identity, observation type, date and reference period.
- `calendar_ingestion_runs`, `calendar_ingestion_errors`, and `calendar_data_quality_checks`: run outcomes, retries, source freshness and validation evidence. Quality checks require an exact dataset/source association and validate any event or observation reference against that association.
- `calendar_data_deletion_requests` and `calendar_data_deletion_audit`: operator-approved, dataset-scoped purges. Shared event data must be reconciled first. The audit records purge counts and its retention basis only when the approved request explicitly permits retention.

Schedule and observation versions reject updates at the database layer; a correction is inserted as a new version and linked as a revision. Deletion remains available to operators if a source licence requires removal. `scheduled_at_utc` is nullable. Date-only releases stay date-only. Times without a documented timezone/offset are preserved as source-local time and are not converted by guessing. Source impact is `unknown` unless a source provides it; local keyword heuristics are not used in this new API.

Actuals, consensus, previous values, revised previous values and EconomicLab forecasts are separate types. Consensus requires a source/provider identity; EconomicLab forecasts require a model identity. No forecast values are seeded.

Every event-linked observation must carry a source event identity that maps to the same event and dataset. Consensus observations therefore require an explicit provider-to-event mapping; they cannot be attached to a calendar event by indicator or recency alone. Revision records must link observations for the same event as well as the same indicator, dataset/source identity, type, date and reference period.

An observation can be inserted only after its referenced run has completed successfully as a scheduled-live or manual-live-test run, has persisted records, and carries the database-set `response_evidence_verified` attestation. The ingestion RPC sets that attestation only after validating the exact response bytes, digest, endpoint, HTTP status, adapter version, record count and receipt time; fixture and failure runs remain unattested. The observation trigger rechecks the run, exact dataset/source association, evidence shape and endpoint. Public observation and revision views independently require this provenance and current dataset permissions; revision publication requires both referenced observations to pass the same view. The event observation view uses the same successful-run provenance rule.

Observation persistence occurs after the ingestion RPC has committed its completed run. The current schedule ingestion RPC does not ingest economic observations itself; a future observation connector must first use a controlled ingestion path that records its own validated live run, then insert observations referencing that run. SQL fixtures can exercise the database rules with synthetic response bytes, but cannot establish that a real live source was contacted or that a real-world observation was returned.

The BEA release schedule does not provide a permanent event identifier in the reviewed payload. Its adapter uses a BEA-specific, bounded key formed from normalized release name, calendar year and within-year occurrence ordinal; a date move within the same occurrence keeps the identity and creates a new schedule version. This avoids global title matching. If BEA inserts/reorders same-name occurrences or moves a release across years, the ordinal key may change; those cases need operator review rather than fuzzy merging. No ingestion may overwrite existing canonical event metadata: only a dataset explicitly authorized to create canonical metadata can create an event, and subsequent source records only add identity/payload/schedule history. Cross-provider event linking remains a curated operation, not a global name match.

## API contract

All endpoints are GET-only, versioned under `/v1`, return JSON with `schemaVersion: "1.0"`, and use stable error objects: `{"error":{"code":"...","message":"..."}}`. List results use `data` and `pagination` with `limit`, `offset`, `total`, `nextOffset`, and `previousOffset`.

| Endpoint | Behavior |
|---|---|
| `GET /v1/calendar/events` | Filters: `country`, `currency`, `from`, `to`, `category`, `impact`, `status`; pagination `limit` (1–100, default 50) and `offset`. Date range is inclusive and capped at 366 days. |
| `GET /v1/calendar/events/{event_id}` | Returns one canonical event or 404. |
| `GET /v1/calendar/countries` | Country/currency/timezone and live operational status. A country becomes operational only when a source has passed a live connector run and has a fresh success. |
| `GET /v1/calendar/sources` | One row per registered dataset scope with safe source metadata, attribution and current operational/permission flags. Private evidence URLs/notes, verifier identity, revocation reasons and raw source payloads are not included. It never presents one scope's approval as source-wide permission. |
| `GET /v1/indicators` | Optional country/currency/category filters and pagination. |
| `GET /v1/indicators/{indicator_id}` | One canonical indicator or 404. |
| `GET /v1/indicators/{indicator_id}/observations` | Optional date/type filters and pagination. |
| `GET /v1/indicators/{indicator_id}/revisions` | Immutable revision links and old/new values. |
| `GET /v1/status` | Registry, source, event, indicator and ingestion freshness counts; `no-store`. |

Unknown/duplicate filters, invalid dates, reversed/oversized date ranges, invalid UUIDs and out-of-range pagination return 400 before database access. Event `from`/`to` use inclusive normalized scheduled dates; exact timestamps are indexed by their UTC date while date-only events retain the source date and have no inferred time or timezone. The API returns 503 when the separate database is unconfigured or unavailable. It never substitutes static/sample data. Events, observations, source permissions, country operational flags and status use `no-store` so stale edge responses cannot outlive a permission revocation. The stable indicator registry remains cacheable.

The public source endpoint reads only the deliberately safe `api_calendar_sources` view and applies a Worker-side field allowlist as a second boundary. Private licence evidence is available only through `internal_calendar_dataset_permissions` to the server-side service role; raw source records and base tables are not granted to API roles. The Worker has no direct access to calendar base tables, including observations or ingestion runs. AI-use permission is independent of API redistribution. There is no EconomicLab AI consumer or AI API: EconomicLab AI access is disabled until a separately authorized interface is implemented. An API approval does not approve EconomicLab AI use or model training; third-party customer use remains subject to their own rights and applicable API terms.

## Ingestion and operation

`worker/calendar/ingestion.mjs` provides a three-attempt exponential backoff with jitter and partial-source isolation. The first independent adapter is BEA's official release-date JSON, producing schedule-only records with unknown impact and null figures. The source is not active by default. The Worker hashes the exact response bytes returned by `fetch`, then submits the digest and a bounded base64 copy of those bytes. The database decodes and hashes those bytes again, and checks endpoint, HTTP status, receipt time, record count and adapter version against the exact dataset. The base64 body is removed before evidence is persisted. The database trusts the private Worker/service-role boundary for the assertion that the bytes came from a live HTTP response and that parsed records correspond to that response; a digest by itself is not proof of origin. SQL/JavaScript test fixtures are synthetic and never establish live connector status.

The scheduled Worker handler is present, and the migration provides a transactional persistence RPC that writes source payloads, stable event/source identity, schedule versions and ingestion-run counts. The RPC refuses disabled/unimplemented datasets, empty or fixture runs, missing/mismatched response evidence, and any dataset without current approved storage, public-display and API-redistribution permissions. The first successful persisted live run marks the dataset `live_tested`; `operational` requires at least two successful, non-empty, persisted scheduled live runs inside the dataset's freshness interval. Public source, country and overall operational status share one health calculation and require current dataset permissions plus a fresh latest scheduled run; a later failed run immediately invalidates current operational status, and an outdated persisted `operational` label is returned as `stale`. Failures have a separate logging RPC.

The migration also provides an operator-only, transactional and idempotent purge function. Create and approve a dataset-scoped deletion request through a controlled database-operator workflow, document the retention basis, and explicitly decide whether minimal deletion-audit metadata may be retained. The Worker service role cannot execute the purge function. A repeated call for a completed request is a no-op and reports `already_completed`; a failed call rolls back the entire purge operation.

An approved purge deletes dataset content and operational traces: source payload records, schedules, observations, revisions, source-event identities, quality checks (including their `details`), dataset-specific indicator/source mappings, ingestion errors and ingestion runs. Its canonical-event candidate set includes both source identities and `metadata_dataset_id`, so a target-owned event is not missed just because it has no identity row. Before deletion it confirms that no other dataset shares any candidate event identity or observation; otherwise it aborts for reconciliation. It leaves the dataset registry row in `disabled` state as a non-ingestible tombstone. Quality checks are dataset-scoped; checks attached to the target event or observation are also removed so foreign-key nulling cannot leave their details behind.

Source permission records and `calendar_source_license_audit` are deliberately not dataset content and are not deleted by the purge. They retain the terms/evidence, approval and revocation history needed to substantiate historical rights decisions. Audit snapshots may include private evidence notes, verifier identities and revocation reasons. They remain restricted by RLS and grants; public roles cannot read the licence tables, audit table, private permission view, or raw source records. Audit rows are append-only: database triggers reject both UPDATE and DELETE while licence inserts and updates continue to record new snapshots. The migration does not impose an arbitrary time-based deletion date. Indefinite retention is a conservative schema default, not a legal determination: EconomicLab's legal/compliance owner must approve the retention basis and scope before real licence evidence is collected. Any later disposal requires a separate documented legal/compliance retention decision and controlled administrative action, not the dataset-content purge.

Deletion-request details and the count-based deletion audit are retained only when `audit_retention_permitted` was explicitly approved. Otherwise the purge removes deletion-audit rows and scrubs dataset ID, requester, reason, retention basis, approver and denial details from every related request; any other still-approved request is changed to `denied` before its dataset scope is removed. The executed request retains only its ID, completion status/timestamps and retention decision. Ingestion runs and errors are always purged because their response evidence, metadata and messages may contain source-specific information and are not treated as legal audit evidence.

Configure `PUBLIC_CALENDAR_DATABASE_URL` and `PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY` only as Worker server-side secrets after provisioning the dedicated project. The URL is restricted to the standard `*.supabase.co` HTTPS project host; the service role key is never returned by API responses.

No cron expression is enabled in `wrangler.jsonc`; do not enable one until the database exists in a dedicated project and rights are approved. Incremental cursors are represented in the run schema for future adapters but are not yet used by BEA's full schedule feed. There is no live connector run or persisted data from this task.

## Security and separation

- The Worker reads `PUBLIC_CALENDAR_DATABASE_URL` and `PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY` only in server-side environment bindings. Never put the key in frontend assets, a checked-in config file, or logs.
- Use a newly provisioned Supabase project dedicated to the public website. Do not use any URL or credential from `app.economiclab.co.za`.
- The migration enables RLS and explicitly revokes base-table access from `anon`, `authenticated`, and the Worker service role. It revokes `CREATE` on `public` from `PUBLIC`, `anon`, `authenticated`, and `service_role`, while retaining the schema usage the Worker needs for views and RPCs. Security-definer functions use `search_path = pg_catalog, pg_temp` and schema-qualify application objects. It grants the Worker `SELECT` on the safe API views and the private permission view needed by ingestion, and execution only on ingestion/failure RPCs. The purge function is operator-only. API access is through the Worker only.
- Requests are read-only; query values are allowlisted/validated and pagination is bounded. Upstream and database failures are logged without returning database bodies, secrets, or provider credentials.
- This public API foundation does not enable broad CORS. Same-origin website calls need no CORS; public cross-origin access requires a separate explicit decision and abuse/rate-limit policy.
- Configure Cloudflare rate limits and secrets only after approval. No secrets, database, deployment, cron trigger, production setting, or DNS record was created or changed.

## Risks and staged next work

1. Provision/approve a **separate** public-site Supabase project and secure Worker secrets. Apply the migration there only after reviewing it; never apply to the authenticated app project.
2. Obtain legal/data-owner approval for each source and dataset, especially storage and API redistribution. Keep unresolved sources blocked.
3. Validate BEA's live schedule payload and obtain dataset-specific rights. Confirm the ordinal identity policy against actual BEA schedule changes, then run one controlled live test and at least two successful persisted scheduled ingestions before treating it as operational.
4. Add official release/actual connectors in a controlled order: US (BLS/BEA/FRED series as rights allow), Euro area (Eurostat/ECB), UK (ONS/BoE), then jurisdictions with verified machine-readable access. Keep unverified Chinese and South African access methods explicitly unavailable rather than scraping.
5. Add indicators and source-series mappings only after selecting precise official series IDs and units. Do not seed an arbitrary economic indicator catalogue.
6. Add a licensed consensus source only after a written agreement covers commercial display, customer-facing API redistribution, caching/history and AI use.
7. Enable the Cron trigger only after database, source permissions, alerting, retry handling and rollback have been verified in staging.
8. Integrate the public calendar UI only after the API has approved, tested data. Keep unavailable actual/consensus/previous fields visibly unavailable.

### Main implementation files

- `worker/calendar/registry.mjs` — initial country/source registry.
- `worker/calendar/api.mjs` and `worker/calendar/database.mjs` — versioned API and server-side PostgREST access.
- `worker/calendar/normalize.mjs`, `worker/calendar/ingestion.mjs`, `worker/calendar/adapters/bea.mjs` — canonicalization, retry/license gate and initial schedule adapter.
- `worker/functions/index.mjs` and `worker/index.mjs` — additive Worker routing and scheduled-handler entry point.
- `supabase/migrations/20261204120000_create_independent_calendar.sql` — prepared, **unapplied** independent schema and permission-gated persistence functions.
- `test/calendar-api.test.mjs` — API validation, security, source registry, normalization, license gating, retry and partial-outage tests.
- `supabase/tests/economic_calendar.sql` — isolated-database integration checks for permissions, evidence hashes, observation-to-run provenance, fixture/unverified rejection, revision publication, source/run/event identities, date-only constraints, operational status, append-only licence audit history, retention and schema/function grants. It was not executed: no isolated PostgreSQL database was available, and no database was provisioned or contacted.

## Official references reviewed

- [FRED API key requirements](https://fred.stlouisfed.org/docs/api/api_key.html) and [FRED legal terms](https://fred.stlouisfed.org/legal/).
- [BEA API guide](https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf) and [release-date JSON](https://apps.bea.gov/API/signup/release_dates.json).
- [Census API user guide](https://www.census.gov/data/developers/guidance/api-user-guide.html), [Eurostat API guide](https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-getting-started), [ONS developer portal](https://developer.ons.gov.uk/), [e-Stat API guide](https://www.e-stat.go.jp/api/api/index.php/en/api-info/api-guide), and [e-Stat FAQ](https://www.e-stat.go.jp/api/api/index.php/en/api-dev/faq).
- [Statistics Canada WDS guide](https://www.statcan.gc.ca/en/developers/wds/user-guide), [Bank of Canada Valet docs](https://www.bankofcanada.ca/valet/docs), [Federal Reserve data](https://www.federalreserve.gov/data.htm), [Bank of England database](https://www.bankofengland.co.uk/boeapps/database/), [BoJ statistics](https://www.boj.or.jp/en/statistics/), [China NBS releases](https://www.stats.gov.cn/english/PressRelease/), [ABS APIs](https://www.abs.gov.au/statistics/application-programming-interfaces-apis), [Swiss FSO PxWeb API](https://www.pxweb.bfs.admin.ch/api/v1/en), and [SARB statistics](https://www.resbank.co.za/en/home/what-we-do/statistics).

