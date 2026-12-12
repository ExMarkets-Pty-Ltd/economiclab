(function (root, factory) {
  'use strict';

  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && root.document) {
    api.mount(root);
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const BROKERS = Object.freeze([
    Object.freeze({
      id: 'fp-markets',
      name: 'FP Markets',
      aliases: ['FPMarkets'],
      logo: '/assets/images/fpmarkets black logo.png',
      darkLogo: '/assets/images/fpmarkets white logo.png',
      website: 'https://www.fpmarkets.com/switch-to-fp-markets/?fpm-affiliate-utm-source=IB&fpm-affiliate-agt=64822',
      accountType: 'ECN/Raw',
      spread: 'Starting from 0.0 pips',
      commission: 'Zero',
      leverage: 'Up to 1:500, subject to account terms',
      minimumDeposit: '$2',
      minimumDepositDetails: 'The $2 minimum applies only to the qualifying funding option; other payment methods or account types may have higher minimums. FP Markets lists AUD 100 or equivalent for Standard and Raw MT4/MT5 accounts.',
      regulation: 'FSCA, FSP Number: 50926',
      instruments: 'Forex, CFDs'
    }),
    Object.freeze({
      id: 'hfm',
      name: 'HFM',
      aliases: ['HF Markets'],
      logo: '/assets/images/hfmarkets black logo.png',
      darkLogo: '/assets/images/hfmarkets white logo.png',
      website: 'https://www.hfm.com/za/en/?refid=30554002',
      accountType: 'Pro',
      spread: 'From 0.6 pip — Pro account',
      commission: 'Zero',
      leverage: 'Up to 1:2000, subject to adjustment and account terms',
      minimumDeposit: '$100',
      regulation: 'FSCA, FSP Number: 46632',
      instruments: 'Forex, CFDs'
    }),
    Object.freeze({
      id: 'xm',
      name: 'XM',
      aliases: [],
      logo: '/assets/images/xm black logo.png',
      darkLogo: '/assets/images/xm white logo.png',
      website: 'https://www.xmza.com/referral?token=T0jxFOzgLP0PUO8vsXtpiA',
      accountType: 'Ultra Low',
      spread: 'From 0.8 — Ultra Low account',
      commission: 'Zero',
      leverage: 'Up to 1:1000, subject to account and entity terms',
      minimumDeposit: '$5',
      regulation: 'FSCA, FSP Number: 49976',
      instruments: 'Forex, CFDs'
    }),
    Object.freeze({
      id: 'blackbull-markets',
      name: 'BlackBull Markets',
      aliases: ['BlackBull'],
      logo: '/assets/images/BlackBull Black Logo.png',
      darkLogo: '/assets/images/BlackBull White logo.png',
      website: 'https://blackbull.com/en/live-account/?cmp=5p0z2d3q&refid=8398',
      accountType: 'ECN Standard',
      spread: 'From 0.8 pips - Standard account',
      commission: 'Zero',
      leverage: 'Up to 1:500, subject to entity and account terms',
      minimumDeposit: '$0',
      regulation: 'Not FSCA-regulated; FMA NZ / FSA Seychelles entities',
      instruments: 'Forex, CFDs'
    })
  ]);

  const COMPARISON_FIELDS = Object.freeze([
    Object.freeze({ label: 'Featured account', key: 'accountType' }),
    Object.freeze({ label: 'Regulatory information', key: 'regulation' }),
    Object.freeze({ label: 'Minimum deposit', key: 'minimumDeposit' }),
    Object.freeze({ label: 'Spreads', key: 'spread' }),
    Object.freeze({ label: 'Commission', key: 'commission' }),
    Object.freeze({ label: 'Maximum leverage', key: 'leverage' }),
    Object.freeze({ label: 'Tradable instruments', key: 'instruments' })
  ]);

  function normalizeSearch(value) {
    return String(value || '').trim().toLocaleLowerCase();
  }

  function filterBrokers(brokers, filters) {
    filters = filters || {};
    const query = normalizeSearch(filters.search);
    return brokers.filter(function (broker) {
      const nameMatches = !query ||
        [broker.name].concat(broker.aliases || []).some(function (name) {
          return normalizeSearch(name).includes(query);
        });
      return nameMatches &&
        (!filters.regulation || broker.regulation === filters.regulation) &&
        (!filters.accountType || broker.accountType === filters.accountType);
    });
  }

  function sortBrokers(brokers, key, direction) {
    const sign = direction === 'desc' ? -1 : 1;
    return brokers.slice().sort(function (left, right) {
      return sign * String(left[key] || '').localeCompare(String(right[key] || ''), undefined, {
        sensitivity: 'base'
      });
    });
  }

  function sortDirectoryBrokers(brokers, key, direction) {
    if (key) return sortBrokers(brokers, key, direction);

    const featured = brokers.filter(function (broker) { return broker.id === 'fp-markets'; });
    const remaining = brokers.filter(function (broker) { return broker.id !== 'fp-markets'; });
    return featured.concat(sortBrokers(remaining, 'name', 'asc'));
  }

  function addComparisonId(ids, id, brokers) {
    brokers = brokers || BROKERS;
    if (!brokers.some(function (broker) { return broker.id === id; }) || ids.includes(id)) {
      return ids.slice();
    }
    return ids.concat(id);
  }

  function removeComparisonId(ids, id) {
    return ids.filter(function (selectedId) { return selectedId !== id; });
  }

  function getInitialComparisonIds(search, brokers) {
    brokers = brokers || BROKERS;
    const params = new URLSearchParams(search || '');
    const requestedIds = (params.get('brokers') || '').split(',').filter(Boolean);
    return requestedIds.reduce(function (selected, id) {
      return addComparisonId(selected, id, brokers);
    }, []);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function brokerById(id) {
    return BROKERS.find(function (broker) { return broker.id === id; });
  }

  function brokerIdentityMarkup(broker) {
    return '<span class="broker-identity">' +
      '<span class="broker-identity__logo">' +
        '<img class="logo-light" src="' + escapeHtml(broker.logo) + '" alt="" loading="lazy">' +
        '<img class="logo-dark" src="' + escapeHtml(broker.darkLogo) + '" alt="" loading="lazy">' +
      '</span>' +
      '<strong>' + escapeHtml(broker.name) + '</strong>' +
    '</span>';
  }

  function renderSidebar() {
    const marketIds = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'XAUUSD', 'USDIndex'];
    const marketPanels = marketIds.map(function (id) {
      return '<div class="market-panel" data-id="' + id + '"></div>';
    }).join('');

    return '<section class="terminal-panel broker-widget" aria-labelledby="broker-sessions-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-sessions-title">Market Sessions</h2></div>' +
        '<div data-live-session-widget aria-live="polite"><p class="broker-widget__loading">Loading session times…</p></div>' +
      '</section>' +
      '<section class="terminal-panel broker-widget" aria-labelledby="broker-market-watch-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-market-watch-title">Market Watch</h2></div>' +
        '<div id="live-market-grid" class="broker-market-grid" data-market-symbols="' + marketIds.join(',') + '">' +
          marketPanels +
        '</div>' +
        '<p id="market-disclosure" class="terminal-disclosure" role="status" aria-live="polite">Loading available market data…</p>' +
      '</section>' +
      '<section class="terminal-panel broker-widget" aria-labelledby="broker-calendar-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-calendar-title">Economic Calendar</h2>' +
          '<a href="/calendar">Full calendar</a></div>' +
        '<div class="broker-calendar-preview" data-calendar-root data-calendar-view="preview"></div>' +
      '</section>' +
      '<section class="terminal-panel broker-widget" aria-labelledby="broker-resources-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-resources-title">Broker Resources</h2></div>' +
        '<ul class="broker-resource-list">' +
          '<li><a href="/brokers/">Forex Brokers</a></li>' +
          '<li><a href="/brokers/broker-comparison/">Broker Comparison</a></li>' +
          '<li><a href="/markets/forex/">Forex market information</a></li>' +
          '<li><a href="/calendar">Economic Calendar</a></li>' +
        '</ul>' +
      '</section>';
  }

  function renderPageLayout(root, title, intro) {
    root.innerHTML =
      '<div class="broker-page-layout">' +
        '<section class="broker-page-main" aria-labelledby="broker-page-title">' +
          '<div class="terminal-panel broker-page-heading">' +
            '<h1 id="broker-page-title">' + escapeHtml(title) + '</h1>' +
            '<p>' + escapeHtml(intro) + '</p>' +
          '</div>' +
          '<div data-broker-page-content></div>' +
        '</section>' +
        '<aside class="broker-sidebar" aria-label="Market information and broker resources">' +
          renderSidebar() +
        '</aside>' +
      '</div>';
  }

  function renderDirectory(root) {
    renderPageLayout(
      root,
      'Forex Brokers',
      'Research available broker information and compare selected account features, trading conditions and regulatory details.'
    );

    const content = root.querySelector('[data-broker-page-content]');
    content.innerHTML =
      '<section class="terminal-panel broker-tools" aria-label="Broker search and filters">' +
        '<div class="broker-filter-grid">' +
          '<label>Search broker name<input type="search" data-broker-search placeholder="Search brokers" autocomplete="off"></label>' +
          '<label>Regulation<select data-broker-filter="regulation"><option value="">All regulatory information</option>' +
            Array.from(new Set(BROKERS.map(function (broker) { return broker.regulation; }))).map(function (value) {
              return '<option value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</option>';
            }).join('') +
          '</select></label>' +
          '<label>Account type<select data-broker-filter="accountType"><option value="">All account types</option>' +
            Array.from(new Set(BROKERS.map(function (broker) { return broker.accountType; }))).sort().map(function (value) {
              return '<option value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</option>';
            }).join('') +
          '</select></label>' +
          '<button class="broker-button broker-button--secondary" type="button" data-clear-filters>Clear filters</button>' +
        '</div>' +
        '<p class="broker-filter-note">Platform and headquarters filters are not shown because those fields are not available in the existing broker data.</p>' +
      '</section>' +
      '<section class="terminal-panel broker-listing" aria-labelledby="broker-listing-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-listing-title">Broker directory</h2>' +
          '<span data-broker-result-count></span></div>' +
        '<div class="broker-table-scroll" role="region" aria-label="Broker directory table" tabindex="0">' +
          '<table class="broker-data-table broker-directory-table">' +
            '<thead><tr>' +
              '<th scope="col" data-sort-heading="name"><button type="button" data-sort="name">Broker</button></th>' +
              '<th scope="col" data-sort-heading="regulation"><button type="button" data-sort="regulation">Regulation</button></th>' +
              '<th scope="col" data-sort-heading="accountType"><button type="button" data-sort="accountType">Account type</button></th>' +
              '<th scope="col">Spreads</th><th scope="col">Commission</th>' +
              '<th scope="col">Minimum deposit</th><th scope="col">Leverage</th>' +
              '<th scope="col">Broker site</th><th scope="col">Compare</th>' +
            '</tr></thead><tbody data-broker-rows></tbody>' +
          '</table>' +
        '</div>' +
        '<div class="broker-compare-actions">' +
          '<p data-compare-status aria-live="polite">Select at least two brokers to compare.</p>' +
          '<button class="broker-button" type="button" data-compare-selected disabled>Compare selected (0)</button>' +
        '</div>' +
      '</section>' +
      '<p class="broker-data-notice">The broker details shown are drawn from existing EconomicLab listings and have not been independently verified. Terms may vary by entity and jurisdiction; confirm current information directly with each broker.</p>' +
      '<section class="terminal-panel broker-disclosure">' +
        '<h2>Important information</h2>' +
        '<p>EconomicLab may receive compensation when users visit or open accounts through broker links. Trading forex and CFDs involves substantial risk of loss and may not be suitable for all investors. Consider your circumstances and verify fees, leverage, account requirements and regulatory status before making a decision.</p>' +
      '</section>';

    const state = {
      search: '',
      regulation: '',
      accountType: '',
      sortKey: null,
      sortDirection: 'asc',
      compareIds: []
    };

    function updateDirectory() {
      const filtered = sortDirectoryBrokers(filterBrokers(BROKERS, state), state.sortKey, state.sortDirection);
      const rows = content.querySelector('[data-broker-rows]');
      rows.innerHTML = filtered.length ? filtered.map(function (broker) {
        const selected = state.compareIds.includes(broker.id);
        return '<tr>' +
          '<th scope="row">' + brokerIdentityMarkup(broker) + '</th>' +
          '<td>' + escapeHtml(broker.regulation) + '</td>' +
          '<td>' + escapeHtml(broker.accountType) + '</td>' +
          '<td>' + escapeHtml(broker.spread) + '</td>' +
          '<td>' + escapeHtml(broker.commission) + '</td>' +
          '<td>' + escapeHtml(broker.minimumDeposit) +
            (broker.minimumDepositDetails
              ? '<small class="broker-data-table__note">' + escapeHtml(broker.minimumDepositDetails) + '</small>'
              : '') +
          '</td>' +
          '<td>' + escapeHtml(broker.leverage) + '</td>' +
          '<td><a href="' + escapeHtml(broker.website) + '" target="_blank" rel="noopener noreferrer">Visit site ↗</a></td>' +
          '<td><button class="broker-button broker-button--small" type="button" data-compare-toggle="' + broker.id + '" aria-pressed="' + selected + '">' +
            (selected ? 'Remove' : 'Add') +
          '</button></td>' +
        '</tr>';
      }).join('') : '<tr><td class="broker-empty-row" colspan="9">No brokers match these filters.</td></tr>';

      content.querySelector('[data-broker-result-count]').textContent =
        filtered.length + (filtered.length === 1 ? ' broker' : ' brokers');
      content.querySelectorAll('[data-sort-heading]').forEach(function (heading) {
        const active = heading.dataset.sortHeading === state.sortKey;
        heading.setAttribute('aria-sort', active ? (state.sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
        const button = heading.querySelector('button');
        const label = button.textContent;
        button.textContent = label.replace(/\s[↑↓]$/, '') + (active ? (state.sortDirection === 'asc' ? ' ↑' : ' ↓') : '');
      });

      const compareButton = content.querySelector('[data-compare-selected]');
      compareButton.textContent = 'Compare selected (' + state.compareIds.length + ')';
      compareButton.disabled = state.compareIds.length < 2;
      content.querySelector('[data-compare-status]').textContent = state.compareIds.length < 2
        ? 'Select at least two brokers to compare.'
        : state.compareIds.length + ' brokers selected for comparison.';
    }

    content.addEventListener('input', function (event) {
      if (event.target.matches('[data-broker-search]')) {
        state.search = event.target.value;
        updateDirectory();
      }
    });
    content.addEventListener('change', function (event) {
      if (event.target.matches('[data-broker-filter="regulation"]')) {
        state.regulation = event.target.value;
        updateDirectory();
      }
      if (event.target.matches('[data-broker-filter="accountType"]')) {
        state.accountType = event.target.value;
        updateDirectory();
      }
    });
    content.addEventListener('click', function (event) {
      const sortButton = event.target.closest('[data-sort]');
      if (sortButton) {
        const key = sortButton.dataset.sort;
        state.sortDirection = state.sortKey === key && state.sortDirection === 'asc' ? 'desc' : 'asc';
        state.sortKey = key;
        updateDirectory();
        return;
      }

      const compareToggle = event.target.closest('[data-compare-toggle]');
      if (compareToggle) {
        const id = compareToggle.dataset.compareToggle;
        state.compareIds = state.compareIds.includes(id)
          ? removeComparisonId(state.compareIds, id)
          : addComparisonId(state.compareIds, id, BROKERS);
        updateDirectory();
        return;
      }

      if (event.target.closest('[data-clear-filters]')) {
        state.search = '';
        state.regulation = '';
        state.accountType = '';
        content.querySelector('[data-broker-search]').value = '';
        content.querySelector('[data-broker-filter="regulation"]').value = '';
        content.querySelector('[data-broker-filter="accountType"]').value = '';
        updateDirectory();
        return;
      }

      if (event.target.closest('[data-compare-selected]') && state.compareIds.length >= 2) {
        const params = new URLSearchParams({ brokers: state.compareIds.join(',') });
        root.ownerDocument.defaultView.location.href = '/brokers/broker-comparison/?' + params.toString();
      }
    });

    updateDirectory();
  }

  function renderComparison(root, search) {
    renderPageLayout(
      root,
      'Compare Forex Brokers',
      'Select brokers to compare the account, trading-condition and regulatory information currently available in EconomicLab listings.'
    );

    const content = root.querySelector('[data-broker-page-content]');
    content.innerHTML =
      '<section class="terminal-panel broker-selector" aria-labelledby="broker-selector-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-selector-title">Select brokers</h2></div>' +
        '<label for="broker-search">Search brokers</label>' +
        '<input id="broker-search" type="search" data-comparison-search placeholder="Search broker name" autocomplete="off">' +
        '<div class="broker-selector__controls">' +
          '<label class="sr-only" for="broker-select">Broker to add</label>' +
          '<select id="broker-select" data-broker-select><option value="">Select a broker</option></select>' +
          '<button class="broker-button" type="button" data-add-selected disabled>Add broker</button>' +
          '<button class="broker-button broker-button--secondary" type="button" data-clear-comparison disabled>Clear comparison</button>' +
        '</div>' +
        '<p class="broker-selector__search-status" data-broker-search-status aria-live="polite"></p>' +
        '<p class="broker-selector__status" data-comparison-status aria-live="polite"></p>' +
        '<div class="broker-selected-list" data-selected-brokers aria-label="Selected brokers"></div>' +
      '</section>' +
      '<section class="terminal-panel broker-comparison" aria-labelledby="broker-comparison-title">' +
        '<div class="terminal-section-bar"><h2 id="broker-comparison-title">Side-by-side comparison</h2></div>' +
        '<div data-comparison-output></div>' +
      '</section>' +
      '<p class="broker-data-notice">The broker details shown are drawn from existing EconomicLab listings and have not been independently verified. Terms may vary by entity and jurisdiction; confirm current information directly with each broker.</p>' +
      '<section class="terminal-panel broker-disclosure">' +
        '<h2>Important information</h2>' +
        '<p>EconomicLab may receive compensation when users visit or open accounts through broker links. Trading forex and CFDs involves substantial risk of loss and may not be suitable for all investors. Verify current fees, leverage, account requirements and regulatory status directly with each broker.</p>' +
      '</section>';

    let selectedIds = getInitialComparisonIds(search, BROKERS);
    const searchInput = content.querySelector('[data-comparison-search]');
    const brokerSelect = content.querySelector('[data-broker-select]');

    function renderPicker() {
      const query = normalizeSearch(searchInput.value);
      const options = BROKERS.filter(function (broker) {
        return !selectedIds.includes(broker.id) &&
          (!query || [broker.name].concat(broker.aliases).some(function (name) {
            return normalizeSearch(name).includes(query);
          }));
      });
      brokerSelect.innerHTML = '<option value="">Select a broker</option>' + options.map(function (broker) {
        return '<option value="' + broker.id + '">' + escapeHtml(broker.name) + '</option>';
      }).join('');
      content.querySelector('[data-add-selected]').disabled = !options.length || !brokerSelect.value;
      content.querySelector('[data-broker-search-status]').textContent = !options.length ? query
          ? 'No unselected brokers match this search.'
          : 'All available brokers are already selected.'
        : '';
    }

    function renderComparisonTable() {
      const selected = selectedIds.map(brokerById).filter(Boolean);
      const selectedContainer = content.querySelector('[data-selected-brokers]');
      selectedContainer.innerHTML = selected.length ? selected.map(function (broker) {
        return '<span class="broker-selected-item">' +
          escapeHtml(broker.name) +
          '<button type="button" data-remove-broker="' + broker.id + '" aria-label="Remove ' + escapeHtml(broker.name) + '">Remove</button>' +
        '</span>';
      }).join('') : '<p class="broker-empty-state">No brokers selected yet. Search for a broker above and add it to compare.</p>';

      content.querySelector('[data-clear-comparison]').disabled = selected.length === 0;
      content.querySelector('[data-comparison-status]').textContent = selected.length
        ? selected.length + (selected.length === 1 ? ' broker selected.' : ' brokers selected.')
        : 'Choose one or more brokers to build a comparison.';

      const output = content.querySelector('[data-comparison-output]');
      if (!selected.length) {
        output.innerHTML = '<p class="broker-empty-state">Your comparison will appear here after you add brokers.</p>';
        return;
      }

      output.innerHTML =
        '<div class="broker-table-scroll" role="region" aria-label="Broker comparison table" tabindex="0">' +
          '<table class="broker-data-table broker-comparison-table">' +
            '<thead><tr><th scope="col">Information</th>' +
              selected.map(function (broker) {
                return '<th scope="col"><div class="broker-comparison-heading">' +
                  brokerIdentityMarkup(broker) +
                  '<a href="' + escapeHtml(broker.website) + '" target="_blank" rel="noopener noreferrer">Broker site ↗</a>' +
                '</div></th>';
              }).join('') +
            '</tr></thead>' +
            '<tbody>' + COMPARISON_FIELDS.map(function (field) {
              return '<tr><th scope="row">' + escapeHtml(field.label) + '</th>' +
                selected.map(function (broker) {
                  const value = broker[field.key];
                  const details = field.key === 'minimumDeposit' ? broker.minimumDepositDetails : '';
                  return '<td>' + escapeHtml(value === null || value === undefined || value === '' ? 'Not listed' : value) +
                    (details ? '<small class="broker-data-table__note">' + escapeHtml(details) + '</small>' : '') +
                  '</td>';
                }).join('') +
              '</tr>';
            }).join('') + '</tbody>' +
          '</table>' +
        '</div>';
    }

    content.addEventListener('input', function (event) {
      if (event.target.matches('[data-comparison-search]')) {
        renderPicker();
      }
    });
    content.addEventListener('change', function (event) {
      if (event.target.matches('[data-broker-select]')) {
        content.querySelector('[data-add-selected]').disabled = !event.target.value;
      }
    });
    content.addEventListener('click', function (event) {
      if (event.target.closest('[data-add-selected]')) {
        selectedIds = addComparisonId(selectedIds, brokerSelect.value, BROKERS);
        brokerSelect.value = '';
        renderPicker();
        renderComparisonTable();
        return;
      }

      const removeButton = event.target.closest('[data-remove-broker]');
      if (removeButton) {
        selectedIds = removeComparisonId(selectedIds, removeButton.dataset.removeBroker);
        renderPicker();
        renderComparisonTable();
        return;
      }

      if (event.target.closest('[data-clear-comparison]')) {
        selectedIds = [];
        renderPicker();
        renderComparisonTable();
      }
    });

    renderPicker();
    renderComparisonTable();
  }

  function mount(browserWindow) {
    const root = browserWindow.document.querySelector('[data-broker-page-root]');
    if (!root) return;
    if (root.dataset.brokerPage === 'comparison') {
      renderComparison(root, browserWindow.location.search);
    } else {
      renderDirectory(root);
    }
  }

  return Object.freeze({
    brokers: BROKERS,
    comparisonFields: COMPARISON_FIELDS,
    filterBrokers: filterBrokers,
    sortBrokers: sortBrokers,
    sortDirectoryBrokers: sortDirectoryBrokers,
    addComparisonId: addComparisonId,
    removeComparisonId: removeComparisonId,
    getInitialComparisonIds: getInitialComparisonIds,
    mount: mount
  });
});
