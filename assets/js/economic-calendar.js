(function () {
  'use strict';

  const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF', 'CNY', 'ZAR'];
  const IMPACTS = ['high', 'medium', 'low', 'holiday'];
  const CATEGORIES = [
    'Growth', 'Inflation', 'Employment', 'Central Bank', 'Bonds', 'Housing',
    'Consumer', 'Business surveys', 'Speeches', 'Manufacturing', 'Trade', 'Miscellaneous'
  ];
  const TIME_ZONES = [
    'UTC', 'Africa/Johannesburg', 'America/New_York', 'America/Chicago',
    'America/Los_Angeles', 'Europe/London', 'Europe/Brussels', 'Asia/Tokyo',
    'Asia/Shanghai', 'Australia/Sydney'
  ];
  const CONTEXT = {
    Growth: 'Growth releases measure changes in economic output or activity. Traders monitor them as one input into the outlook for demand and policy.',
    Inflation: 'Inflation releases measure changes in prices or purchasing power. They can inform expectations for monetary policy.',
    Employment: 'Employment releases describe labour-market conditions, including jobs, participation, earnings or unemployment.',
    'Central Bank': 'Central-bank releases communicate policy decisions or guidance. The schedule source does not provide a market consensus.',
    Trade: 'Trade releases report cross-border flows of goods or services and related balances.',
    Consumer: 'Consumer releases describe household activity, spending or confidence.',
    Housing: 'Housing releases describe activity, prices or construction in the housing sector.',
    'Business surveys': 'Business surveys report activity or expectations measured by a survey.',
    Miscellaneous: 'This official release is included in the schedule feed. Consult the source for its scope and methodology.'
  };
  const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const storageKeys = {
    timeZone: 'economiclab-calendar-timezone',
    timeFormat: 'economiclab-calendar-time-format'
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function safeTimeZone(value) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value }).format();
      return value;
    } catch (error) {
      return null;
    }
  }

  function civilDateKey(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const values = {};
    parts.forEach(function (part) {
      if (part.type !== 'literal') values[part.type] = part.value;
    });
    return values.year + '-' + values.month + '-' + values.day;
  }

  function addDays(dateKey, amount) {
    const date = new Date(dateKey + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
  }

  function mondayOf(dateKey) {
    const weekday = new Date(dateKey + 'T12:00:00Z').getUTCDay();
    return addDays(dateKey, weekday === 0 ? -6 : 1 - weekday);
  }

  function firstDayOfMonth(dateKey) {
    return dateKey.slice(0, 8) + '01';
  }

  function lastDayOfMonth(dateKey) {
    const date = new Date(dateKey.slice(0, 8) + '01T12:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + 1);
    date.setUTCDate(0);
    return date.toISOString().slice(0, 10);
  }

  function formatDateKey(dateKey, options) {
    return new Intl.DateTimeFormat(undefined, Object.assign({
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }, options || {})).format(new Date(dateKey + 'T12:00:00Z'));
  }

  function formatEventTime(event, timeZone, timeFormat) {
    if (event.allDay || !event.scheduledAt) return 'All day';
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: timeFormat === '12'
    }).format(new Date(event.scheduledAt));
  }

  function formatEventDate(event, timeZone) {
    if (event.allDay && event.scheduledDate) return event.scheduledDate;
    return civilDateKey(new Date(event.scheduledAt), timeZone);
  }

  function validEvent(event) {
    return event && typeof event.id === 'string' &&
      typeof event.name === 'string' && event.name.trim() &&
      typeof event.currency === 'string' &&
      (event.allDay === true
        ? /^\d{4}-\d{2}-\d{2}$/.test(event.scheduledDate || '') &&
          Number.isFinite(Date.parse(event.scheduledDate + 'T00:00:00Z'))
        : Number.isFinite(Date.parse(event.scheduledAt)));
  }

  function eventIsUpcoming(event, now, timeZone) {
    if (event.status === 'published') return false;
    if (event.scheduledAt) return Date.parse(event.scheduledAt) > now;
    return event.allDay === true && event.scheduledDate >= civilDateKey(new Date(now), timeZone);
  }

  function eventSortValue(event) {
    if (event.scheduledAt) return Date.parse(event.scheduledAt);
    if (event.allDay && event.scheduledDate) return Date.parse(event.scheduledDate + 'T00:00:00Z');
    return Number.MAX_SAFE_INTEGER;
  }

  function loadSavedValue(key, fallback) {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function saveValue(key, value, root) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      const status = root.querySelector('[data-calendar-status]');
      status.textContent = 'This browser could not save the calendar preference.';
      return false;
    }
  }

  function dateRangeLabel(start, end) {
    if (start === end) return formatDateKey(start, { weekday: 'long', month: 'long' });
    return formatDateKey(start) + ' – ' + formatDateKey(end);
  }

  function makeFilterFieldset(title, group, options, selected) {
    return '<fieldset class="calendar-filter-group" data-filter-group="' + group + '">' +
      '<legend>' + title + '</legend>' +
      '<div class="calendar-filter-options">' + options.map(function (option) {
        return '<label><input type="checkbox" value="' + escapeHtml(option) + '"' +
          (selected ? ' checked' : '') + '><span>' + escapeHtml(option) + '</span></label>';
      }).join('') + '</div>' +
      '<div class="calendar-filter-actions">' +
        '<button type="button" data-filter-set="' + group + '" data-value="all">Select all</button>' +
        '<button type="button" data-filter-set="' + group + '" data-value="none">Clear all</button>' +
      '</div>' +
    '</fieldset>';
  }

  function renderCalendarShell(root, preview) {
    if (preview) {
      root.innerHTML =
        '<div class="calendar-preview-meta" data-calendar-sources aria-live="polite">Loading official release schedules…</div>' +
        '<div class="calendar-preview-list" data-calendar-preview-list></div>';
      return;
    }

    root.innerHTML =
      '<div class="calendar-control-layout">' +
        '<div class="calendar-date-controls" aria-label="Calendar date navigation">' +
          '<button type="button" data-action="previous-period" aria-label="Previous period">‹</button>' +
          '<button type="button" data-action="today">Today</button>' +
          '<button type="button" data-action="next-period" aria-label="Next period">›</button>' +
          '<strong data-date-range-label></strong>' +
        '</div>' +
        '<div class="calendar-utility-controls">' +
          '<button type="button" data-action="up-next">Up Next</button>' +
          '<button type="button" data-action="search-focus">Search Events</button>' +
          '<label class="calendar-search-label"><span class="sr-only">Search events</span>' +
            '<input type="search" data-event-search placeholder="Search events" autocomplete="off"></label>' +
          '<button type="button" data-action="toggle-filters" aria-expanded="false">Filter <span class="calendar-filter-count" data-active-filter-count>0</span></button>' +
          '<label class="calendar-timezone-label">Time zone' +
            '<select data-time-zone aria-label="Calendar time zone"></select></label>' +
          '<label class="calendar-timeformat-label">Time' +
            '<select data-time-format aria-label="Time format"><option value="12">12-hour</option><option value="24">24-hour</option></select></label>' +
          '<button type="button" data-action="auto-time-zone" title="Use device time zone">Auto</button>' +
        '</div>' +
      '</div>' +
      '<div class="calendar-date-presets" aria-label="Calendar date presets">' +
        '<button type="button" data-preset="yesterday">Yesterday</button>' +
        '<button type="button" data-preset="tomorrow">Tomorrow</button>' +
        '<button type="button" data-preset="this-week">This week</button>' +
        '<button type="button" data-preset="previous-week">Previous week</button>' +
        '<button type="button" data-preset="next-week">Next week</button>' +
        '<button type="button" data-preset="month">Monthly view</button>' +
        '<div class="calendar-custom-range">' +
          '<label>From <input type="date" data-custom-start></label>' +
          '<label>To <input type="date" data-custom-end></label>' +
          '<button type="button" data-action="apply-custom-range">Apply dates</button>' +
        '</div>' +
      '</div>' +
      '<section class="calendar-filters" data-filters hidden aria-label="Calendar filters">' +
        '<div class="calendar-filters-header"><h2>Filter events</h2><span data-filter-summary>All events</span></div>' +
        '<div class="calendar-filter-groups">' +
          makeFilterFieldset('Currencies', 'currencies', CURRENCIES, true) +
          makeFilterFieldset('Impact', 'impacts', IMPACTS, true) +
          makeFilterFieldset('Event categories', 'categories', CATEGORIES, true) +
        '</div>' +
        '<div class="calendar-filters-footer">' +
          '<button type="button" data-action="reset-filters">Reset</button>' +
          '<button type="button" data-action="apply-filters" class="calendar-primary-action">Apply filters</button>' +
        '</div>' +
      '</section>' +
      '<div class="calendar-export-tools" aria-label="Export calendar events">' +
        '<span>Export filtered events</span>' +
        '<button type="button" data-export="csv">CSV</button>' +
        '<button type="button" data-export="ics">ICS</button>' +
        '<button type="button" data-export="json">JSON</button>' +
      '</div>' +
      '<div class="calendar-source-status" data-calendar-sources aria-live="polite">Loading official release schedules…</div>' +
      '<div class="calendar-legend" aria-label="Impact legend">' +
        '<strong>Impact:</strong><span data-impact="high">High</span><span data-impact="medium">Medium</span>' +
        '<span data-impact="low">Low</span><span data-impact="holiday">Holiday / non-economic</span>' +
        '<span class="calendar-impact-note">Impact is an EconomicLab relevance classification, not a directional signal.</span>' +
      '</div>' +
      '<div class="calendar-table-scroll" tabindex="0" aria-label="Economic events table; scroll horizontally on small screens">' +
        '<table class="calendar-table">' +
          '<thead><tr><th>Date</th><th>Time</th><th>Currency</th><th>Impact</th><th>Event</th><th>Alert</th><th>Detail</th><th>Actual</th><th>Forecast</th><th>Previous</th><th>Graph</th></tr></thead>' +
          '<tbody data-calendar-rows><tr><td colspan="11">Loading schedule data…</td></tr></tbody>' +
        '</table>' +
      '</div>' +
      '<p class="calendar-disclosure">Official schedules only. Consensus forecasts, actual/previous values, historical observations, and delivered alerts are not connected. Missing values are not estimates.</p>' +
      '<p class="calendar-status" data-calendar-status role="status" aria-live="polite"></p>' +
      '<dialog class="calendar-alert-dialog" data-alert-dialog>' +
        '<form method="dialog" class="calendar-alert-form">' +
          '<div class="calendar-dialog-heading"><h2>Event alert preference</h2><button value="close" aria-label="Close">Close</button></div>' +
          '<p data-alert-event></p>' +
          '<fieldset><legend>Preferred alert channels</legend>' +
            '<label><input type="checkbox" value="email"> Email</label>' +
            '<label><input type="checkbox" value="push"> Push notification</label>' +
          '</fieldset>' +
          '<p class="calendar-alert-dependency">Alerts are not connected to an authenticated notification service. Preferences cannot be saved or delivered yet.</p>' +
          '<button type="button" data-alert-save>Save preference</button>' +
          '<p data-alert-status role="status" aria-live="polite"></p>' +
        '</form>' +
      '</dialog>';
  }

  function createCalendar(root, payload) {
    const preview = root.dataset.calendarView === 'preview';
    renderCalendarShell(root, preview);
    const events = (Array.isArray(payload && payload.events) ? payload.events : [])
      .filter(validEvent)
      .sort(function (left, right) {
        return eventSortValue(left) - eventSortValue(right);
      });
    const eventById = new Map(events.map(function (event) { return [event.id, event]; }));
    root.querySelector('[data-calendar-sources]').innerHTML = sourceSummary();
    const savedZone = loadSavedValue(storageKeys.timeZone, 'local');
    const savedFormat = loadSavedValue(storageKeys.timeFormat, '12');
    const initialZone = savedZone === 'local' || safeTimeZone(savedZone) ? savedZone : 'local';
    const timeZoneSelect = root.querySelector('[data-time-zone]');
    const state = {
      timeZone: initialZone,
      timeFormat: savedFormat === '24' ? '24' : '12',
      mode: 'week',
      focusDate: '',
      startDate: '',
      endDate: '',
      search: '',
      expanded: new Set(),
      highlighted: '',
      activeFilters: {
        currencies: new Set(CURRENCIES),
        impacts: new Set(IMPACTS),
        categories: new Set(CATEGORIES)
      },
      draftFilters: null
    };

    if (preview) {
      renderPreview(root, events, payload);
      return;
    }

    [loadSavedValue(storageKeys.timeZone, 'local'), 'local'].concat(TIME_ZONES)
      .filter(function (value, index, list) { return list.indexOf(value) === index; })
      .filter(function (value) { return value === 'local' || safeTimeZone(value); })
      .forEach(function (value) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value === 'local'
          ? 'Device (' + localTimeZone + ')'
          : value.replace(/_/g, ' ');
        timeZoneSelect.appendChild(option);
      });
    timeZoneSelect.value = initialZone;
    root.querySelector('[data-time-format]').value = state.timeFormat;

    function effectiveZone() {
      return state.timeZone === 'local' ? localTimeZone : state.timeZone;
    }

    function resetToWeek(dateKey) {
      const start = mondayOf(dateKey);
      state.mode = 'week';
      state.focusDate = dateKey;
      state.startDate = start;
      state.endDate = addDays(start, 6);
    }

    function setDay(dateKey) {
      state.mode = 'day';
      state.focusDate = dateKey;
      state.startDate = dateKey;
      state.endDate = dateKey;
    }

    function activeCount() {
      return Number(state.activeFilters.currencies.size !== CURRENCIES.length) +
        Number(state.activeFilters.impacts.size !== IMPACTS.length) +
        Number(state.activeFilters.categories.size !== CATEGORIES.length) +
        (state.search.trim() ? 1 : 0);
    }

    function filteredEvents(ignoreDateRange) {
      const zone = effectiveZone();
      return events.filter(function (event) {
        if (!state.activeFilters.currencies.has(event.currency)) return false;
        if (!state.activeFilters.impacts.has(event.impact)) return false;
        if (!state.activeFilters.categories.has(event.category)) return false;
        const query = state.search.trim().toLowerCase();
        if (query && !(event.name + ' ' + event.description + ' ' + event.country).toLowerCase().includes(query)) return false;
        if (ignoreDateRange) return true;
        const eventDate = formatEventDate(event, zone);
        return eventDate >= state.startDate && eventDate <= state.endDate;
      });
    }

    function updateRangeUI() {
      root.querySelector('[data-date-range-label]').textContent = dateRangeLabel(state.startDate, state.endDate);
      root.querySelector('[data-custom-start]').value = state.startDate;
      root.querySelector('[data-custom-end]').value = state.endDate;
    }

    function formatUpdatedAt(value) {
      if (!value) return 'Not supplied';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC'
      }).format(date) + ' UTC';
    }

    function sourceSummary() {
      const sources = Array.isArray(payload && payload.sources) ? payload.sources : [];
      const items = sources.map(function (source) {
        return '<span class="calendar-source-chip ' + (source.status === 'available' ? 'is-available' : 'is-unavailable') + '">' +
          escapeHtml(source.name) + ': ' + (source.status === 'available' ? source.eventCount + ' schedule entries' : 'unavailable') +
          (source.url ? ' <a href="' + escapeHtml(source.url) + '" target="_blank" rel="noopener noreferrer">source</a>' : '') +
          (source.message ? '<small class="calendar-source-warning">' + escapeHtml(source.message) + '</small>' : '') +
          '</span>';
      }).join('');
      return '<strong>Schedule sources</strong> ' + (items || '<span>No official source data returned.</span>') +
        '<span class="calendar-last-updated">Last checked ' + escapeHtml(formatUpdatedAt(payload && payload.loadedAt)) + '</span>' +
        '<span class="calendar-provider-note">No consensus forecast provider connected.</span>';
    }

    function valueCell(value, label) {
      if (value !== null && value !== undefined && value !== '') return '<td>' + escapeHtml(value) + '</td>';
      return '<td title="' + escapeHtml(label) + '">—</td>';
    }

    function detailMarkup(event) {
      const source = event.officialSource || {};
      const contextDescription = CONTEXT[event.category] || CONTEXT.Miscellaneous;
      const description = typeof event.description === 'string' && event.description.trim()
        ? event.description.trim()
        : contextDescription;
      const actual = event.actual == null ? 'Not included in the schedule feed' : event.actual;
      const forecast = event.forecast == null ? 'Unavailable — no licensed consensus source is connected' : event.forecast;
      const previous = event.previous == null ? 'Not included in the schedule feed' : event.previous;
      const revised = event.revisedPrevious == null ? 'No confirmed revision supplied' : event.revisedPrevious;
      const sourceLink = source.url
        ? '<a href="' + escapeHtml(source.url) + '" target="_blank" rel="noopener noreferrer">Open official source</a>'
        : 'Official source link unavailable';
      const index = events.indexOf(event);
      return '<div class="calendar-event-detail">' +
        '<div class="calendar-event-description"><strong>' + escapeHtml(event.name) + '</strong><p>' + escapeHtml(description) + '</p>' +
          (description === contextDescription ? '' : '<p class="calendar-event-context">' + escapeHtml(contextDescription) + '</p>') + '</div>' +
        '<dl><div><dt>Country / currency</dt><dd>' + escapeHtml(event.country) + ' · ' + escapeHtml(event.currency) + '</dd></div>' +
          '<div><dt>Category / impact</dt><dd>' + escapeHtml(event.category) + ' · ' + escapeHtml(event.impact) + ' (EconomicLab classification)</dd></div>' +
          '<div><dt>Published time-zone basis</dt><dd>' + escapeHtml(event.sourceTimeZone || event.timezone || 'Not supplied') + ' ' + escapeHtml(event.sourceOffset || '') + '</dd></div>' +
          '<div><dt>Schedule source</dt><dd>' + escapeHtml(source.name || 'Not supplied') + ' · ' + sourceLink + '</dd></div>' +
          '<div><dt>Actual</dt><dd>' + escapeHtml(actual) + '</dd></div>' +
          '<div><dt>Consensus forecast</dt><dd>' + escapeHtml(forecast) + '</dd></div>' +
          '<div><dt>Previous / revised</dt><dd>' + escapeHtml(previous) + ' / ' + escapeHtml(revised) + '</dd></div>' +
          '<div><dt>Publication time</dt><dd>' + escapeHtml(event.publishedAt ? formatEventTime(event, effectiveZone(), state.timeFormat) : 'Not supplied by schedule source') + '</dd></div>' +
          '<div><dt>Release frequency</dt><dd>Not supplied by this schedule source</dd></div>' +
          '<div><dt>Next scheduled release</dt><dd>Not supplied by this schedule source</dd></div>' +
          '<div><dt>Last updated</dt><dd>' + escapeHtml(formatUpdatedAt(event.lastUpdated || payload.loadedAt)) + '</dd></div></dl>' +
        '<div class="calendar-event-actions">' +
          '<button type="button" data-alert-index="' + index + '">Set alert</button>' +
          '<button type="button" data-history-index="' + index + '" aria-expanded="false">Historical graph</button>' +
        '</div>' +
        '<div class="calendar-history-state" data-history-state="' + index + '" hidden>No official historical observations are attached to this schedule feed. No synthetic data is shown.</div>' +
      '</div>';
    }

    function renderRows() {
      const rows = root.querySelector('[data-calendar-rows]');
      const visible = filteredEvents(false);
      if (!visible.length) {
        const anySource = (payload.sources || []).some(function (source) { return source.status === 'available'; });
        rows.innerHTML = '<tr><td colspan="11">' +
          (anySource ? 'No events match this date range and filter selection.' : 'Official schedule data is unavailable. Use the source links above or try again later.') +
          '</td></tr>';
        return;
      }

      const grouped = new Map();
      visible.forEach(function (event) {
        const key = formatEventDate(event, effectiveZone());
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(event);
      });

      let html = '';
      Array.from(grouped.keys()).sort().forEach(function (dateKey) {
        html += '<tr class="calendar-date-row"><th colspan="11">' + escapeHtml(formatDateKey(dateKey, {
          timeZone: 'UTC',
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        })) + '</th></tr>';
        grouped.get(dateKey).forEach(function (event) {
          const index = events.indexOf(event);
          const isExpanded = state.expanded.has(event.id);
          const isHighlighted = state.highlighted === event.id;
          const pending = event.actual == null && eventIsUpcoming(event, Date.now(), effectiveZone());
          const noResultTitle = pending ? 'Pending official result' : 'No result data in this schedule feed';
          html += '<tr class="calendar-event-row' + (isHighlighted ? ' is-up-next' : '') + '" data-event-row="' + index + '">' +
            '<td>' + escapeHtml(formatDateKey(dateKey)) + '</td>' +
            '<td>' + escapeHtml(formatEventTime(event, effectiveZone(), state.timeFormat)) + '</td>' +
            '<td><span class="calendar-currency">' + escapeHtml(event.currency) + '</span></td>' +
            '<td><span class="calendar-impact" data-impact="' + escapeHtml(event.impact) + '">' + escapeHtml(event.impact) + '</span></td>' +
            '<td class="calendar-event-name">' +
              '<button type="button" data-event-toggle="' + index + '" aria-expanded="' + isExpanded + '">' + escapeHtml(event.name) + '</button>' +
              (event.status === 'published' ? '<small>Published</small>' : '') +
            '</td>' +
            '<td><button type="button" class="calendar-row-action" data-alert-index="' + index + '">Alert</button></td>' +
            '<td><button type="button" class="calendar-row-action" data-event-toggle="' + index + '" aria-expanded="' + isExpanded + '">Detail</button></td>' +
            valueCell(event.actual, noResultTitle) +
            valueCell(event.forecast, 'No licensed consensus provider connected') +
            valueCell(event.previous, 'Previous value not included in this schedule feed') +
            '<td><button type="button" class="calendar-row-action" data-history-index="' + index + '" aria-expanded="false">Graph</button></td>' +
          '</tr>';
          if (isExpanded) {
            html += '<tr class="calendar-detail-row" data-detail-row="' + index + '"><td colspan="11">' + detailMarkup(event) + '</td></tr>';
          }
        });
      });
      rows.innerHTML = html;
      if (state.highlighted) {
        const highlight = root.querySelector('[data-event-row="' + events.indexOf(eventById.get(state.highlighted)) + '"]');
        if (highlight) highlight.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    function renderFilterSummary() {
      const count = activeCount();
      root.querySelector('[data-active-filter-count]').textContent = String(count);
      root.querySelector('[data-filter-summary]').textContent = count
        ? count + ' active filter' + (count === 1 ? '' : 's')
        : 'All events';
    }

    function renderAll() {
      updateRangeUI();
      renderFilterSummary();
      root.querySelector('[data-event-search]').value = state.search;
      renderRows();
    }

    function preset(name) {
      const today = civilDateKey(new Date(), effectiveZone());
      state.highlighted = '';
      if (name === 'today') return setDay(today);
      if (name === 'yesterday') return setDay(addDays(today, -1));
      if (name === 'tomorrow') return setDay(addDays(today, 1));
      if (name === 'this-week') return resetToWeek(today);
      if (name === 'previous-week') return resetToWeek(addDays(mondayOf(today), -7));
      if (name === 'next-week') return resetToWeek(addDays(mondayOf(today), 7));
      if (name === 'month') {
        state.mode = 'month';
        state.focusDate = today;
        state.startDate = firstDayOfMonth(today);
        state.endDate = lastDayOfMonth(today);
      }
    }

    function changePeriod(direction) {
      if (state.mode === 'day') {
        setDay(addDays(state.focusDate, direction));
      } else if (state.mode === 'month') {
        const date = new Date(state.focusDate + 'T12:00:00Z');
        date.setUTCMonth(date.getUTCMonth() + direction);
        state.focusDate = date.toISOString().slice(0, 10);
        state.startDate = firstDayOfMonth(state.focusDate);
        state.endDate = lastDayOfMonth(state.focusDate);
      } else {
        const length = Math.max(1, Math.round((Date.parse(state.endDate + 'T12:00:00Z') - Date.parse(state.startDate + 'T12:00:00Z')) / 86400000) + 1);
        const amount = state.mode === 'week' ? 7 : length;
        state.startDate = addDays(state.startDate, amount * direction);
        state.endDate = addDays(state.endDate, amount * direction);
        state.focusDate = state.startDate;
      }
      state.highlighted = '';
      renderAll();
    }

    function copyDraftFilters() {
      return {
        currencies: new Set(state.activeFilters.currencies),
        impacts: new Set(state.activeFilters.impacts),
        categories: new Set(state.activeFilters.categories)
      };
    }

    function readDraftFilters() {
      const filters = { currencies: new Set(), impacts: new Set(), categories: new Set() };
      root.querySelectorAll('.calendar-filter-group').forEach(function (fieldset) {
        const group = fieldset.dataset.filterGroup;
        fieldset.querySelectorAll('input:checked').forEach(function (input) {
          filters[group].add(input.value);
        });
      });
      return filters;
    }

    function updateFilterCheckboxes(filters) {
      root.querySelectorAll('.calendar-filter-group').forEach(function (fieldset) {
        const values = filters[fieldset.dataset.filterGroup];
        fieldset.querySelectorAll('input').forEach(function (input) {
          input.checked = values.has(input.value);
        });
      });
    }

    function openAlert(index) {
      const event = events[index];
      if (!event) return;
      root.querySelector('[data-alert-event]').textContent = event.name;
      root.querySelector('[data-alert-status]').textContent = '';
      root.querySelectorAll('.calendar-alert-form input[type="checkbox"]').forEach(function (input) {
        input.checked = false;
      });
      root.querySelector('[data-alert-dialog]').showModal();
    }

    function exportEvents(format) {
      const selected = filteredEvents(false);
      if (!selected.length) {
        root.querySelector('[data-calendar-status]').textContent = 'There are no filtered events to export.';
        return;
      }
      let content;
      let type;
      let extension;
      if (format === 'json') {
        content = JSON.stringify({
          exportedAt: new Date().toISOString(),
          timeZone: effectiveZone(),
          dateRange: { start: state.startDate, end: state.endDate },
          filters: {
            currencies: Array.from(state.activeFilters.currencies),
            impacts: Array.from(state.activeFilters.impacts),
            categories: Array.from(state.activeFilters.categories),
            search: state.search
          },
          sources: payload.sources || [],
          events: selected
        }, null, 2);
        type = 'application/json';
        extension = 'json';
      } else if (format === 'ics') {
        const icsEscape = function (value) {
          return String(value || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
        };
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EconomicLab//Economic Calendar//EN', 'CALSCALE:GREGORIAN'];
        selected.forEach(function (event) {
          if (!event.scheduledAt && !(event.allDay && event.scheduledDate)) return;
          const startLine = event.allDay
            ? 'DTSTART;VALUE=DATE:' + event.scheduledDate.replace(/-/g, '')
            : 'DTSTART:' + new Date(event.scheduledAt).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
          const endLine = event.allDay
            ? 'DTEND;VALUE=DATE:' + addDays(event.scheduledDate, 1).replace(/-/g, '')
            : null;
          lines.push(
            'BEGIN:VEVENT',
            'UID:' + icsEscape(event.id) + '@economiclab.co.za',
            'DTSTAMP:' + stamp,
            startLine,
            ...(endLine ? [endLine] : []),
            'SUMMARY:' + icsEscape(event.name + ' (' + event.currency + ')'),
            'DESCRIPTION:' + icsEscape((event.description || '') + ' Source: ' + ((event.officialSource || {}).url || '')),
            'URL:' + icsEscape(((event.officialSource || {}).url || '')),
            'END:VEVENT'
          );
        });
        lines.push('END:VCALENDAR');
        content = lines.join('\r\n');
        type = 'text/calendar;charset=utf-8';
        extension = 'ics';
      } else {
        const csvEscape = function (value) {
          let text = value == null ? '' : String(value);
          if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
          return '"' + text.replace(/"/g, '""') + '"';
        };
        const headers = ['Scheduled UTC', 'Local date', 'Local time', 'Time zone', 'Currency', 'Country', 'Impact', 'Category', 'Event', 'Actual', 'Forecast', 'Previous', 'Revised previous', 'Official source', 'Source URL', 'Status'];
        const records = selected.map(function (event) {
          return [
            event.scheduledAt,
            formatEventDate(event, effectiveZone()),
            formatEventTime(event, effectiveZone(), state.timeFormat),
            effectiveZone(),
            event.currency,
            event.country,
            event.impact,
            event.category,
            event.name,
            event.actual,
            event.forecast,
            event.previous,
            event.revisedPrevious,
            ((event.officialSource || {}).name || ''),
            ((event.officialSource || {}).url || ''),
            event.status
          ];
        });
        content = [headers, ...records].map(function (row) { return row.map(csvEscape).join(','); }).join('\r\n');
        type = 'text/csv;charset=utf-8';
        extension = 'csv';
      }
      const blob = new Blob([content], { type: type });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'economiclab-calendar-' + state.startDate + '-to-' + state.endDate + '.' + extension;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      root.querySelector('[data-calendar-status]').textContent = selected.length + ' event' + (selected.length === 1 ? '' : 's') + ' exported as ' + extension.toUpperCase() + '.';
    }

    root.addEventListener('click', function (event) {
      const action = event.target.closest('[data-action]');
      const presetButton = event.target.closest('[data-preset]');
      const filterSet = event.target.closest('[data-filter-set]');
      const eventToggle = event.target.closest('[data-event-toggle]');
      const historyButton = event.target.closest('[data-history-index]');
      const alertButton = event.target.closest('[data-alert-index]');
      const exportButton = event.target.closest('[data-export]');

      if (action) {
        switch (action.dataset.action) {
          case 'today':
            preset('today');
            renderAll();
            break;
          case 'previous-period':
            changePeriod(-1);
            break;
          case 'next-period':
            changePeriod(1);
            break;
          case 'up-next': {
            const next = filteredEvents(true).find(function (item) {
              return eventIsUpcoming(item, Date.now(), effectiveZone());
            });
            if (!next) {
              root.querySelector('[data-calendar-status]').textContent = 'No upcoming event matches the current filters.';
              break;
            }
            const dateKey = formatEventDate(next, effectiveZone());
            setDay(dateKey);
            state.highlighted = next.id;
            state.expanded.add(next.id);
            renderAll();
            root.querySelector('[data-calendar-status]').textContent = 'Next scheduled event: ' + next.name;
            break;
          }
          case 'search-focus':
            root.querySelector('[data-event-search]').focus();
            break;
          case 'toggle-filters': {
            const panel = root.querySelector('[data-filters]');
            panel.hidden = !panel.hidden;
            action.setAttribute('aria-expanded', String(!panel.hidden));
            if (!panel.hidden) {
              state.draftFilters = copyDraftFilters();
              updateFilterCheckboxes(state.draftFilters);
            }
            break;
          }
          case 'apply-filters':
            state.activeFilters = readDraftFilters();
            root.querySelector('[data-filters]').hidden = true;
            root.querySelector('[data-action="toggle-filters"]').setAttribute('aria-expanded', 'false');
            renderAll();
            break;
          case 'reset-filters':
            state.activeFilters = {
              currencies: new Set(CURRENCIES),
              impacts: new Set(IMPACTS),
              categories: new Set(CATEGORIES)
            };
            state.draftFilters = copyDraftFilters();
            state.search = '';
            updateFilterCheckboxes(state.draftFilters);
            root.querySelector('[data-filters]').hidden = true;
            root.querySelector('[data-action="toggle-filters"]').setAttribute('aria-expanded', 'false');
            renderAll();
            break;
          case 'apply-custom-range': {
            const start = root.querySelector('[data-custom-start]').value;
            const end = root.querySelector('[data-custom-end]').value;
            if (!start || !end || start > end) {
              root.querySelector('[data-calendar-status]').textContent = 'Choose a valid date range with the start on or before the end.';
              break;
            }
            state.mode = 'custom';
            state.focusDate = start;
            state.startDate = start;
            state.endDate = end;
            renderAll();
            break;
          }
          case 'auto-time-zone':
            state.timeZone = 'local';
            timeZoneSelect.value = 'local';
            saveValue(storageKeys.timeZone, 'local', root);
            renderAll();
            break;
          default:
            break;
        }
      } else if (presetButton) {
        preset(presetButton.dataset.preset);
        renderAll();
      } else if (filterSet) {
        const fieldset = root.querySelector('[data-filter-group="' + filterSet.dataset.filterSet + '"]');
        fieldset.querySelectorAll('input').forEach(function (input) {
          input.checked = filterSet.dataset.value === 'all';
        });
      } else if (eventToggle) {
        const selected = events[Number(eventToggle.dataset.eventToggle)];
        if (!selected) return;
        if (state.expanded.has(selected.id)) state.expanded.delete(selected.id);
        else state.expanded.add(selected.id);
        renderRows();
      } else if (historyButton) {
        const index = Number(historyButton.dataset.historyIndex);
        const selected = events[index];
        if (!selected) return;
        state.expanded.add(selected.id);
        renderRows();
        const statePanel = root.querySelector('[data-history-state="' + index + '"]');
        statePanel.hidden = !statePanel.hidden;
        root.querySelector('[data-history-index="' + index + '"]').setAttribute('aria-expanded', String(!statePanel.hidden));
      } else if (alertButton) {
        openAlert(Number(alertButton.dataset.alertIndex));
      } else if (exportButton) {
        exportEvents(exportButton.dataset.export);
      } else if (event.target.closest('[data-alert-save]')) {
        root.querySelector('[data-alert-status]').textContent = 'Nothing was saved or sent. An authenticated alert service is not connected.';
      }
    });

    root.querySelector('[data-event-search]').addEventListener('input', function (event) {
      state.search = event.target.value;
      renderRows();
      renderFilterSummary();
    });

    root.querySelector('[data-time-zone]').addEventListener('change', function (event) {
      state.timeZone = event.target.value;
      saveValue(storageKeys.timeZone, state.timeZone, root);
      renderAll();
    });

    root.querySelector('[data-time-format]').addEventListener('change', function (event) {
      state.timeFormat = event.target.value === '24' ? '24' : '12';
      saveValue(storageKeys.timeFormat, state.timeFormat, root);
      renderAll();
    });

    root.querySelector('[data-alert-dialog]').addEventListener('click', function (event) {
      if (event.target === event.currentTarget) event.currentTarget.close();
    });

    resetToWeek(civilDateKey(new Date(), effectiveZone()));
    renderAll();
  }

  function renderPreview(root, events, payload) {
    const savedZone = loadSavedValue(storageKeys.timeZone, 'local');
    const selectedZone = savedZone === 'local' ? localTimeZone : safeTimeZone(savedZone) || localTimeZone;
    const selectedFormat = loadSavedValue(storageKeys.timeFormat, '12') === '24' ? '24' : '12';
    const sourceList = Array.isArray(payload && payload.sources) ? payload.sources : [];
    root.querySelector('[data-calendar-sources]').innerHTML =
      sourceList.map(function (source) {
        return '<span class="calendar-source-chip ' + (source.status === 'available' ? 'is-available' : 'is-unavailable') + '">' +
          escapeHtml(source.name) + ': ' + (source.status === 'available' ? source.eventCount + ' schedule entries' : 'unavailable') + '</span>';
      }).join(' ') + '<span class="calendar-provider-note">Consensus forecasts unavailable</span>';
    const now = Date.now();
    const upcoming = events.filter(function (event) {
      return eventIsUpcoming(event, now, localTimeZone);
    }).slice(0, 6);
    const list = root.querySelector('[data-calendar-preview-list]');
    list.innerHTML = upcoming.length ? upcoming.map(function (event) {
      return '<article class="calendar-preview-event">' +
        '<span class="calendar-impact" data-impact="' + escapeHtml(event.impact) + '">' + escapeHtml(event.impact) + '</span>' +
        '<time datetime="' + escapeHtml(event.scheduledAt) + '">' +
          escapeHtml(formatDateKey(formatEventDate(event, selectedZone), { month: 'short', day: 'numeric' })) +
          ' · ' + escapeHtml(formatEventTime(event, selectedZone, selectedFormat)) + '</time>' +
        '<span class="calendar-preview-currency">' + escapeHtml(event.currency) + '</span>' +
        '<strong>' + escapeHtml(event.name) + '</strong>' +
        '<span class="calendar-preview-forecast">Forecast unavailable</span>' +
      '</article>';
    }).join('') : '<p class="calendar-empty-state">No upcoming events are available from the connected official schedules. Check the source links or open the full calendar.</p>';
  }

  const roots = Array.from(document.querySelectorAll('[data-calendar-root]'));
  if (!roots.length) return;

  fetch('/.netlify/functions/economic-calendar', {
    headers: { Accept: 'application/json' }
  }).then(function (response) {
    return response.json().then(function (payload) {
      return { payload: payload, ok: response.ok };
    });
  }).then(function (result) {
    roots.forEach(function (root) {
      createCalendar(root, result.payload);
      if (!result.ok && root.dataset.calendarView !== 'preview') {
        root.querySelector('[data-calendar-status]').textContent = 'No official calendar source is available right now.';
      }
    });
  }).catch(function (error) {
    console.error('Unable to load EconomicLab official calendar schedules', error);
    roots.forEach(function (root) {
      const preview = root.dataset.calendarView === 'preview';
      const payload = {
        events: [],
        sources: [
          {
            name: 'U.S. Bureau of Economic Analysis',
            url: 'https://www.bea.gov/news/schedule',
            status: 'unavailable',
            message: error.message
          },
          {
            name: 'UK Office for National Statistics',
            url: 'https://www.ons.gov.uk/releasecalendar',
            status: 'unavailable',
            message: error.message
          }
        ]
      };
      createCalendar(root, payload);
      if (preview) {
        root.querySelector('[data-calendar-preview-list]').innerHTML = '<p class="calendar-empty-state">Official schedule service unavailable. No sample events are shown.</p>';
      } else {
        root.querySelector('[data-calendar-status]').textContent = error.message;
      }
    });
  });
})();
