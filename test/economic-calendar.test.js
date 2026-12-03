const assert = require('node:assert/strict');
const test = require('node:test');
const { handler, parseBeaReleases, parseOnsFeed } = require('../netlify/functions/economic-calendar.js');

test('BEA release dates become deduplicated UTC schedule events without result estimates', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const schedule = {
    'Gross Domestic Product': {
      release_dates: ['2026-12-23T13:30:00+00:00', '2026-12-23T13:30:00+00:00']
    },
    'Outdoor Recreation Economic Statistics': {
      release_dates: ['2026-12-10T15:00:00+00:00']
    }
  };

  const events = parseBeaReleases(schedule, now);
  assert.equal(events.length, 1);
  assert.equal(events[0].currency, 'USD');
  assert.equal(events[0].scheduledAt, '2026-12-23T13:30:00.000Z');
  assert.equal(events[0].category, 'Growth');
  assert.equal(events[0].impact, 'high');
  assert.equal(events[0].actual, null);
  assert.equal(events[0].forecast, null);
  assert.equal(events[0].previous, null);
});

test('ONS RSS schedule parses published offsets and rejects non-ONS links', () => {
  const feed = '<?xml version="1.0"?><rss><channel>' +
    '<item><title>GDP monthly estimate, UK</title>' +
    '<link>https://www.ons.gov.uk/releases/gdpmonthlyestimate</link>' +
    '<description>Monthly GDP &amp; output estimates</description>' +
    '<guid>ons-gdp-monthly</guid><pubDate>Fri, 11 Dec 2026 07:00:00 +0000</pubDate></item>' +
    '<item><title>GDP unrelated</title><link>https://example.com/not-ons</link>' +
    '<pubDate>Fri, 11 Dec 2026 07:00:00 +0000</pubDate></item>' +
    '</channel></rss>';
  const events = parseOnsFeed(feed, 'scheduled', Date.parse('2026-12-01T00:00:00Z'));

  assert.equal(events.length, 1);
  assert.equal(events[0].currency, 'GBP');
  assert.equal(events[0].scheduledAt, '2026-12-11T07:00:00.000Z');
  assert.equal(events[0].description, 'Monthly GDP & output estimates');
  assert.equal(events[0].officialSource.name, 'UK Office for National Statistics');
});

test('calendar endpoint reports partial official-source availability', async (context) => {
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  context.after(() => {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  global.fetch = async (url) => {
    if (url.includes('bea.gov')) {
      return {
        ok: true,
        json: async () => ({ 'Gross Domestic Product': { release_dates: [future] } })
      };
    }
    if (url.includes('type-upcoming')) {
      return {
        ok: true,
        text: async () => '<rss><channel></channel></rss>'
      };
    }
    return { ok: false, status: 503, text: async () => '' };
  };

  const response = await handler({ httpMethod: 'GET' });
  const payload = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(payload.dataStatus, 'partial');
  assert.equal(payload.sources[0].status, 'available');
  assert.equal(payload.sources[1].status, 'available');
  assert.match(payload.sources[1].message, /unavailable/);
  assert.equal(payload.events.length, 1);
  assert.equal(payload.coverage.consensusForecasts, false);
});
