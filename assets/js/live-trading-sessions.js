(function (root, factory) {
  'use strict';

  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && root.document) {
    api.mount(root);
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const SESSION_CONFIG = Object.freeze([
    Object.freeze({ name: 'Sydney', timeZone: 'Australia/Sydney', open: '08:00', close: '17:00' }),
    Object.freeze({ name: 'Tokyo', timeZone: 'Asia/Tokyo', open: '09:00', close: '18:00' }),
    Object.freeze({ name: 'London', timeZone: 'Europe/London', open: '08:00', close: '17:00' }),
    Object.freeze({ name: 'New York', timeZone: 'America/New_York', open: '08:00', close: '17:00' })
  ]);
  const WEEKDAY_INDEX = Object.freeze({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 });
  const CLOSING_SOON_SECONDS = 60 * 60;

  function isExcludedPath(pathname) {
    const path = pathname.toLowerCase().replace(/\/+$/, '') || '/';
    return /^\/(?:about|contact|policies|legal)(?:\.html|\/|$)/.test(path) ||
      /^\/(?:privacy-policy|terms-of-use|cookies-policy|disclaimer)(?:\.html|\/|$)/.test(path);
  }

  function localPartsAt(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date);
    const values = {};
    parts.forEach(function (part) {
      if (part.type !== 'literal') values[part.type] = part.value;
    });
    return {
      year: Number(values.year),
      month: Number(values.month),
      day: Number(values.day),
      weekday: WEEKDAY_INDEX[values.weekday],
      hour: Number(values.hour),
      minute: Number(values.minute),
      second: Number(values.second)
    };
  }

  function parseClock(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    if (!match) {
      throw new RangeError('Session hours must use 24-hour HH:MM values');
    }
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function shiftDate(parts, days) {
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }

  function weekdayForDate(dateParts) {
    return new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day)).getUTCDay();
  }

  function zonedTimeToUtc(dateParts, minutes, timeZone) {
    const target = Date.UTC(
      dateParts.year,
      dateParts.month - 1,
      dateParts.day,
      Math.floor(minutes / 60),
      minutes % 60
    );
    let guess = target;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const local = localPartsAt(new Date(guess), timeZone);
      const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
      const adjustment = target - represented;
      if (adjustment === 0) return new Date(guess);
      guess += adjustment;
    }
    return new Date(guess);
  }

  function isForexMarketOpen(date) {
    const newYork = localPartsAt(date, 'America/New_York');
    const localMinutes = newYork.hour * 60 + newYork.minute;
    if (newYork.weekday === 6) return false;
    if (newYork.weekday === 5 && localMinutes >= 17 * 60) return false;
    if (newYork.weekday === 0 && localMinutes < 17 * 60) return false;
    return true;
  }

  function formatLocalTime(date, timeZone) {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).format(date);
  }

  function formatCountdown(totalSeconds) {
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const clock = [hours, minutes, seconds].map(function (value) {
      return String(value).padStart(2, '0');
    }).join(':');
    return days ? days + 'd ' + clock : clock;
  }

  function sessionWindow(session, parts, now) {
    const openingMinute = parseClock(session.open);
    const closingMinute = parseClock(session.close);
    if (openingMinute === closingMinute) {
      throw new RangeError('Session opening and closing times must differ');
    }

    const currentMinute = parts.hour * 60 + parts.minute;
    let isScheduledOpen = false;
    let closeDayOffset = 0;
    let openingWeekday = parts.weekday;
    if (openingMinute < closingMinute) {
      isScheduledOpen = currentMinute >= openingMinute && currentMinute < closingMinute;
    } else if (currentMinute >= openingMinute) {
      isScheduledOpen = true;
      closeDayOffset = 1;
    } else if (currentMinute < closingMinute) {
      isScheduledOpen = true;
      openingWeekday = (parts.weekday + 6) % 7;
    }

    if (![1, 2, 3, 4, 5].includes(openingWeekday)) isScheduledOpen = false;
    const open = isScheduledOpen && isForexMarketOpen(now);
    if (!open) return { open: false, openingMinute: openingMinute, closingMinute: closingMinute };

    const closeDate = shiftDate(parts, closeDayOffset);
    const closesAt = zonedTimeToUtc(closeDate, closingMinute, session.timeZone);
    return {
      open: true,
      closesAt: closesAt,
      openingMinute: openingMinute,
      closingMinute: closingMinute
    };
  }

  function nextOpening(session, parts, now, openingMinute) {
    for (let dayOffset = 0; dayOffset <= 14; dayOffset += 1) {
      const date = shiftDate(parts, dayOffset);
      if (![1, 2, 3, 4, 5].includes(weekdayForDate(date))) continue;
      const candidate = zonedTimeToUtc(date, openingMinute, session.timeZone);
      if (candidate <= now || !isForexMarketOpen(candidate)) continue;
      return candidate;
    }
    throw new RangeError('Unable to find the next opening for ' + session.name);
  }

  function getSessionState(session, now) {
    const currentTime = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(currentTime.getTime())) throw new RangeError('Session clock requires a valid date');

    const parts = localPartsAt(currentTime, session.timeZone);
    const openingMinute = parseClock(session.open);
    const window = sessionWindow(session, parts, currentTime);
    const boundary = window.open
      ? window.closesAt
      : nextOpening(session, parts, currentTime, openingMinute);
    const countdownSeconds = Math.max(0, Math.ceil((boundary.getTime() - currentTime.getTime()) / 1000));
    const status = !window.open
      ? 'CLOSED'
      : countdownSeconds <= CLOSING_SOON_SECONDS
        ? 'CLOSING SOON'
        : 'OPEN';

    return {
      name: session.name,
      timeZone: session.timeZone,
      localTime: formatLocalTime(currentTime, session.timeZone),
      openTime: session.open,
      closeTime: session.close,
      status: status,
      countdownLabel: window.open ? 'Closes in' : 'Opens in',
      countdownSeconds: countdownSeconds,
      countdown: formatCountdown(countdownSeconds)
    };
  }

  function renderMarkup() {
    const tapeSessions = SESSION_CONFIG.map(function (session, index) {
      return '<div class="live-session-tape__item" data-session-tape="' + index + '" role="listitem">' +
        '<span class="live-session-tape__dot" data-session-tape-dot aria-hidden="true"></span>' +
        '<span class="live-session-tape__name">' + session.name.toUpperCase() + '</span>' +
        '<span class="live-session-tape__status" data-session-tape-status>CLOSED</span>' +
        '<time class="live-session-tape__time" data-session-tape-time>--:--:--</time>' +
      '</div>';
    }).join('');
    const cards = SESSION_CONFIG.map(function (session, index) {
      return '<article class="live-session-card" data-session-card="' + index + '">' +
        '<div class="live-session-card__heading">' +
          '<span class="live-session-card__dot" data-session-card-dot aria-hidden="true"></span>' +
          '<h3>' + session.name + '</h3>' +
          '<span class="live-session-card__status" data-session-status>CLOSED</span>' +
        '</div>' +
        '<time class="live-session-card__clock" data-session-clock>--:--:--</time>' +
        '<div class="live-session-card__countdown"><span data-session-countdown-label>Opens in</span><strong data-session-countdown>--:--:--</strong></div>' +
        '<dl class="live-session-card__details">' +
          '<div><dt>Opens</dt><dd>' + session.open + '</dd></div>' +
          '<div><dt>Closes</dt><dd>' + session.close + '</dd></div>' +
          '<div class="live-session-card__zone"><dt>Time zone</dt><dd>' + session.timeZone + '</dd></div>' +
        '</dl>' +
      '</article>';
    }).join('');
    const widgetRows = SESSION_CONFIG.map(function (session, index) {
      return '<div class="broker-session-widget__row" data-session-widget="' + index + '">' +
        '<span class="broker-session-widget__dot" aria-hidden="true"></span>' +
        '<strong>' + session.name + '</strong>' +
        '<span class="broker-session-widget__status" data-session-widget-status>CLOSED</span>' +
        '<time data-session-widget-time>--:--:--</time>' +
      '</div>';
    }).join('');
    return {
      tape: '<div class="live-session-tape" aria-label="Live trading sessions">' +
        '<div class="site-container live-session-tape__track" role="list">' + tapeSessions + '</div>' +
      '</div>',
      panel: '<section class="live-sessions-section" aria-labelledby="live-sessions-heading">' +
        '<div class="site-container terminal-container">' +
          '<div class="terminal-panel live-sessions-panel">' +
            '<div class="terminal-section-bar"><h2 id="live-sessions-heading">Live trading sessions</h2>' +
              '<span>Local market times · Forex week: Sunday 17:00–Friday 17:00 New York</span></div>' +
            '<div class="live-sessions-grid">' + cards + '</div>' +
          '</div>' +
        '</div>' +
      '</section>',
      widget: '<div class="broker-session-widget" role="list">' + widgetRows + '</div>'
    };
  }

  function mount(browserWindow) {
    if (isExcludedPath(browserWindow.location.pathname)) return;
    const document = browserWindow.document;
    const header = document.querySelector('.site-nav');
    const main = document.querySelector('main');
    if (!header || document.querySelector('.live-session-tape')) return;

    const markup = renderMarkup();
    header.insertAdjacentHTML('afterend', markup.tape);
    if (main) main.insertAdjacentHTML('afterbegin', markup.panel);
    const panel = main && main.querySelector('.live-sessions-section');
    const mobileLayout = browserWindow.matchMedia('(max-width: 760px)');

    function positionPanel() {
      if (!main || !panel) return;
      if (mobileLayout.matches) {
        if (main.lastElementChild !== panel) main.appendChild(panel);
      } else if (main.firstElementChild !== panel) {
        main.insertBefore(panel, main.firstElementChild);
      }
    }

    positionPanel();

    function update() {
      try {
        const now = new Date();
        const sessionWidget = document.querySelector('[data-live-session-widget]');
        if (sessionWidget && !sessionWidget.dataset.sessionsMounted) {
          sessionWidget.innerHTML = markup.widget;
          sessionWidget.dataset.sessionsMounted = 'true';
        }
        SESSION_CONFIG.forEach(function (session, index) {
          const state = getSessionState(session, now);
          const tapeItem = document.querySelector('[data-session-tape="' + index + '"]');
          const card = document.querySelector('[data-session-card="' + index + '"]');
          const widgetRow = document.querySelector('[data-session-widget="' + index + '"]');
          const open = state.status !== 'CLOSED';
          tapeItem.dataset.status = open ? 'open' : 'closed';
          tapeItem.querySelector('[data-session-tape-status]').textContent = open ? 'OPEN' : 'CLOSED';
          const tapeTime = tapeItem.querySelector('[data-session-tape-time]');
          tapeTime.textContent = state.localTime;
          tapeTime.dateTime = now.toISOString();

          if (widgetRow) {
            widgetRow.dataset.status = open ? 'open' : 'closed';
            widgetRow.querySelector('[data-session-widget-status]').textContent = open ? 'OPEN' : 'CLOSED';
            const widgetTime = widgetRow.querySelector('[data-session-widget-time]');
            widgetTime.textContent = state.localTime;
            widgetTime.dateTime = now.toISOString();
          }

          if (card) {
            card.dataset.status = state.status.toLowerCase().replace(/\s+/g, '-');
            card.querySelector('[data-session-status]').textContent = state.status;
            const clock = card.querySelector('[data-session-clock]');
            clock.textContent = state.localTime;
            clock.dateTime = now.toISOString();
            card.querySelector('[data-session-countdown-label]').textContent = state.countdownLabel;
            card.querySelector('[data-session-countdown]').textContent = state.countdown;
          }
        });
      } catch (error) {
        console.error('Unable to update live trading sessions', error);
        stop();
      }
    }

    let intervalId;
    function start() {
      if (intervalId !== undefined) return;
      update();
      intervalId = browserWindow.setInterval(update, 1000);
    }
    function stop() {
      if (intervalId === undefined) return;
      browserWindow.clearInterval(intervalId);
      intervalId = undefined;
    }

    function handlePageHide() {
      stop();
      mobileLayout.removeEventListener('change', positionPanel);
    }

    function handlePageShow(event) {
      if (!event.persisted) return;
      mobileLayout.addEventListener('change', positionPanel);
      positionPanel();
      start();
    }

    mobileLayout.addEventListener('change', positionPanel);
    start();
    browserWindow.addEventListener('pagehide', handlePageHide);
    browserWindow.addEventListener('pageshow', handlePageShow);
  }

  return Object.freeze({
    sessions: SESSION_CONFIG,
    isExcludedPath: isExcludedPath,
    getSessionState: getSessionState,
    isForexMarketOpen: isForexMarketOpen,
    mount: mount
  });
});
