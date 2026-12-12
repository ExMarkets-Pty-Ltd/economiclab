const assert = require('node:assert/strict');
const test = require('node:test');
const { getSessionState, isExcludedPath, isForexMarketOpen, sessions } =
  require('../assets/js/live-trading-sessions.js');

const session = (name) => sessions.find((item) => item.name === name);
const at = (date) => new Date(date);

test('session states transition at opening, closing-soon, and closing boundaries', () => {
  const london = session('London');
  assert.equal(getSessionState(london, at('2026-03-30T06:59:00Z')).countdownSeconds, 60);
  assert.equal(getSessionState(london, at('2026-03-30T07:00:00Z')).status, 'OPEN');
  assert.equal(getSessionState(london, at('2026-03-30T15:00:00Z')).status, 'CLOSING SOON');
  assert.equal(getSessionState(london, at('2026-03-30T16:00:00Z')).status, 'CLOSED');
});

test('opening countdowns use local wall time across Sydney, London, and New York DST changes', () => {
  const cases = [
    { name: 'Sydney', now: '2026-04-03T06:00:00Z', opens: '2026-04-05T22:00:00Z', expectedSeconds: 64 * 3600 },
    { name: 'London', now: '2026-03-27T17:00:00Z', opens: '2026-03-30T07:00:00Z', expectedSeconds: 62 * 3600 },
    { name: 'New York', now: '2026-03-06T22:00:00Z', opens: '2026-03-09T12:00:00Z', expectedSeconds: 62 * 3600 }
  ];

  for (const entry of cases) {
    const state = getSessionState(session(entry.name), at(entry.now));
    assert.equal(state.status, 'CLOSED', entry.name);
    assert.equal(state.countdownSeconds, entry.expectedSeconds, entry.name);
    assert.equal(at(entry.now).getTime() + state.countdownSeconds * 1000, at(entry.opens).getTime(), entry.name);
  }
});

test('Forex weekend closure overrides local session hours and reopens Sunday at 17:00 New York', () => {
  assert.equal(isForexMarketOpen(at('2026-03-07T18:00:00Z')), false);
  assert.equal(isForexMarketOpen(at('2026-03-08T20:59:00Z')), false);
  assert.equal(isForexMarketOpen(at('2026-03-08T21:00:00Z')), true);
  assert.equal(getSessionState(session('Sydney'), at('2026-03-08T20:59:00Z')).status, 'CLOSED');
  assert.equal(getSessionState(session('Sydney'), at('2026-03-08T21:00:00Z')).status, 'OPEN');
});

test('overnight configurable sessions remain open after midnight when their weekday session began', () => {
  const overnight = {
    name: 'Overnight',
    timeZone: 'Asia/Tokyo',
    open: '22:00',
    close: '02:00'
  };
  assert.equal(getSessionState(overnight, at('2026-03-06T15:00:00Z')).status, 'OPEN');
  assert.equal(getSessionState(overnight, at('2026-03-06T17:00:00Z')).status, 'CLOSED');
});

test('session feature excludes about, contact, policy, and legal routes', () => {
  for (const path of [
    '/about',
    '/about.html',
    '/about/privacy-policy/',
    '/contact',
    '/contact.html',
    '/policies/terms',
    '/legal/disclaimer',
    '/privacy-policy'
  ]) {
    assert.equal(isExcludedPath(path), true, path);
  }
  assert.equal(isExcludedPath('/markets/eurusd'), false);
  assert.equal(isExcludedPath('/economic-calendar.html'), false);
});

test('session feature keeps cards and broker widget without inserting a header tape', () => {
  let insertedPanel = '';
  let insertedWidget = '';
  let intervalCallback;
  const header = { dataset: {} };
  const main = {
    firstElementChild: null,
    lastElementChild: null,
    insertAdjacentHTML(position, markup) {
      assert.equal(position, 'afterbegin');
      insertedPanel = markup;
    },
    querySelector() {
      return null;
    }
  };
  const sessionWidget = {
    dataset: {},
    set innerHTML(markup) {
      insertedWidget = markup;
    }
  };
  const browserWindow = {
    location: { pathname: '/markets' },
    document: {
      querySelector(selector) {
        if (selector === '.site-nav') return header;
        if (selector === 'main') return main;
        if (selector === '[data-live-session-widget]') return sessionWidget;
        return null;
      }
    },
    matchMedia() {
      return {
        matches: false,
        addEventListener() {},
        removeEventListener() {}
      };
    },
    setInterval(callback) {
      intervalCallback = callback;
      return 1;
    },
    clearInterval() {},
    addEventListener() {}
  };

  const { mount } = require('../assets/js/live-trading-sessions.js');
  mount(browserWindow);

  assert.match(insertedPanel, /live-sessions-section/);
  assert.match(insertedPanel, /live-session-card/);
  assert.doesNotMatch(insertedPanel, /live-session-tape/);
  assert.match(insertedWidget, /broker-session-widget__row/);
  assert.equal(Object.hasOwn(header, 'insertAdjacentHTML'), false);
  assert.equal(header.dataset.liveSessionsMounted, 'true');
  assert.equal(typeof intervalCallback, 'function');
});
