# EconomicLab economic calendar

The public calendar is served at `/calendar` and uses the same component on the
homepage preview. Both views request `/.netlify/functions/economic-calendar`;
the function is the sole source of schedule events for both surfaces.

## Integrated official schedules

- **U.S. Bureau of Economic Analysis (BEA):** the machine-readable release
  schedule at <https://apps.bea.gov/API/signup/release_dates.json>, with source
  attribution linking to <https://www.bea.gov/news/schedule>. The integration
  selects major macroeconomic releases and preserves the exact ISO timestamp
  supplied by BEA.
- **UK Office for National Statistics (ONS):** its public release-calendar RSS
  feeds for upcoming and recently published releases at
  <https://www.ons.gov.uk/releasecalendar>. Published RFC 822 offsets are parsed
  and converted to UTC; release pages remain the authoritative source for
  descriptions and results.

The function records source availability independently, returns partial
results if one feed fails, and does not create placeholder events. Schedule
events are windowed to 90 days in the past and 370 days ahead. Source errors
are logged server-side and reported with links in the calendar UI.

## Event model and data provenance

Each event carries a stable source-derived identifier, name, country, currency,
category, EconomicLab impact classification, UTC scheduled timestamp, source
URL, schedule status, source freshness, and nullable actual, forecast,
previous, revised-previous, unit, publication, and history fields.

The BEA and ONS schedule endpoints do not supply a licensed consensus forecast
feed or a normalized actual-results/history service. Accordingly, the current
integration leaves those values null; it does not treat a missing value as
zero, infer a forecast, or manufacture a historical graph. The impact level is
an EconomicLab relevance classification, not a directional market prediction.

The calendar UI supports event detail expansion, impact/currency/category
filters, name search, date and week/month navigation, custom date ranges,
time-zone and 12/24-hour preferences, Up Next, CSV/ICS/JSON export, and an
alert-preference interface. Alert preferences are not saved or delivered
because the public site has no authenticated notification backend.

## Sources awaiting integration

Official schedules identified for future source adapters:

- U.S. Bureau of Labor Statistics release calendar:
  <https://www.bls.gov/schedule/news_release/>
- Federal Reserve FOMC calendars:
  <https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm>
- European Central Bank calendars:
  <https://www.ecb.europa.eu/press/calendars/html/index.en.html>
- Bank of England, Bank of Japan, South African Reserve Bank, and Statistics
  South Africa official publication pages.

These are not shown as calendar events until their schedules can be ingested
and validated without inventing timestamps. Official actual releases and
historical observations need separate, source-specific adapters.

## Commercial data and licensing

No paid provider was selected, contacted for a subscription, or integrated.
Consensus forecasts require a licensed provider and written confirmation of
commercial subscriber display, API, cache, historical-data, redistribution,
and derived-data rights. Do not enable a forecast adapter or commercially
redistribute an additional source until those terms are reviewed and approved.
