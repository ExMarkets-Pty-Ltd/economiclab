# EconomicLab

EconomicLab is a static, multi-page public financial-markets website deployed with Netlify. The authenticated product remains separate at [app.economiclab.co.za](https://app.economiclab.co.za).

## Development

- Run the local Netlify environment with `npm run dev`.
- Netlify publishes the repository root and serves functions from `netlify/functions`.
- The market-data function uses `TWELVEDATA_API_KEY` as a server-side environment variable. Do not put provider credentials in browser code.

## Public sections

- `index.html` — market overview and homepage
- `markets.html` — quote snapshot and searchable instrument table
- `/calendar` — third-party economic calendar
- `/brokers` — broker directory
- `/broker-comparison` — broker comparison page
- `news.html`, `analysis.html`, `trades.html`, `forums.html`, and `education.html` — public information sections

Netlify redirects provide the short public paths and preserve older URLs. The shared public navigation and footer are maintained in `assets/js/main.js` and `assets/components/footer.html`.

## Data availability

Market quotes are requested through the existing Netlify function and Twelve Data integration. The economic calendar is provided by TradingView. No public licensed news feed, forum backend, or sentiment feed is currently configured; pages should make these limitations clear rather than display sample data as live content.
