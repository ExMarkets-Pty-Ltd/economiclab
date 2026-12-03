/* EconomicLab market-data client module
 - Expects a secure serverless proxy endpoint that returns a normalized JSON array of market objects.
 - DOES NOT contain any private API key. Deploy a serverless proxy to call the chosen provider.

 Normalized market object format expected from server-side proxy:
 [
   {
     symbol: 'EURUSD',        // internal id
     name: 'EUR/USD',
     providerSymbol: 'OANDA:EURUSD', // optional provider-specific symbol
     price: 1.23456,
     previousClose: 1.23000,
     change: 0.00456,        // price - previousClose (optional if provided)
     changePercent: 0.37,    // percent (optional if provided)
     marketStatus: 'OPEN',   // or 'CLOSED' or 'N/A'
     timestamp: '2026-08-10T12:34:56Z' // ISO timestamp when price was valid
   },
   ...
 ]

 If no proxy is configured (MARKET_DATA_ENDPOINT empty), the UI will show a graceful "Market data temporarily unavailable" message.
*/
(function(){
  'use strict';

  // Configuration
  var MARKET_REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes
  var PROVIDER_SYMBOL_BATCH_SIZE = 8; // Twelve Data Basic tier: 8 API credits per minute
  var PROVIDER_BATCH_DELAY = 60 * 1000;
  var MARKET_DATA_ENDPOINT = '/.netlify/functions/market-data';
  var MARKET_DISCLOSURE = 'Market data provided via EconomicLab. Prices may be delayed depending on the source and licensing.';

  // Internal market list (internal IDs only). Provider symbol mapping happens server-side.
  var MARKETS = [
    { id: 'EURUSD', display: 'EUR/USD' },
    { id: 'GBPUSD', display: 'GBP/USD' },
    { id: 'AUDUSD', display: 'AUD/USD' },
    { id: 'NZDUSD', display: 'NZD/USD' },
    { id: 'USDJPY', display: 'USD/JPY' },
    { id: 'USDCHF', display: 'USD/CHF' },
    { id: 'USDCAD', display: 'USD/CAD' },
    { id: 'USDZAR', display: 'USD/ZAR' },
    { id: 'XAUUSD', display: 'Gold' },
    { id: 'USOIL', display: 'Crude Oil (WTI)' },
    { id: 'USDIndex', display: 'US Dollar Index' },
    { id: 'BTCUSD', display: 'Bitcoin' }
  ];

  // Only request these verified symbols from the backend to avoid provider batch failures.
  var SUPPORTED_IDS = ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'USDZAR', 'XAUUSD', 'USOIL', 'USDIndex', 'BTCUSD'];

  var grid = document.getElementById('live-market-grid');
  var disclosure = document.getElementById('market-disclosure');
  var requestedIds = SUPPORTED_IDS.slice();
  var lastSuccessfulFetchAt = null;
  var refreshTimer = null;
  var backoffMultiplier = 1;
  var requestInProgress = false;

  function formatNumberForInstrument(id, value){
    if (value === null || value === undefined || isNaN(value)) return '-';
    switch(id){
      case 'EURUSD':
      case 'GBPUSD':
      case 'AUDUSD':
      case 'NZDUSD':
      case 'USDCHF':
      case 'USDCAD':
      case 'USDZAR':
        return value.toFixed(5);
      case 'USDJPY':
        return value.toFixed(3);
      case 'XAUUSD':
        return value.toFixed(2);
      case 'USOIL':
        return value.toFixed(2);
      case 'USDIndex':
        return value.toFixed(2);
      case 'BTCUSD':
        if (value >= 1000) return value.toLocaleString(undefined, {maximumFractionDigits:2});
        return value.toLocaleString(undefined, {maximumFractionDigits:2});
      default:
        return value;
    }
  }

  function createLoadingCard(container, display){
    container.innerHTML = '';
    var header = document.createElement('div'); header.className = 'market-panel__header';
    var label = document.createElement('a'); label.className = 'market-panel__label'; label.textContent = display;
    var id = container.getAttribute('data-id');
    var route = getInstrumentRoute(id);
    if (route) label.href = route;
    header.appendChild(label);
    container.appendChild(header);
    var val = document.createElement('div'); val.className = 'market-panel__value'; val.textContent = '';
    container.appendChild(val);
    var meta = document.createElement('p'); meta.className = 'market-panel__meta'; meta.textContent = 'Loading market data...'; container.appendChild(meta);
  }

  function createErrorCard(container, display){
    container.innerHTML = '';
    var header = document.createElement('div'); header.className = 'market-panel__header';
    var label = document.createElement('a'); label.className = 'market-panel__label'; label.textContent = display;
    var id = container.getAttribute('data-id');
    var route = getInstrumentRoute(id);
    if (route) label.href = route;
    header.appendChild(label);
    container.appendChild(header);
    var meta = document.createElement('p'); meta.className = 'market-panel__meta'; meta.textContent = 'Market data temporarily unavailable'; container.appendChild(meta);
  }

  function renderMarketCard(container, market){
    container.innerHTML = '';
    var header = document.createElement('div'); header.className = 'market-panel__header';
    var config = MARKETS.find(function(item){ return item.id === (market.id || market.symbol); });
    var label = document.createElement('a'); label.className = 'market-panel__label';
    label.textContent = config ? config.display : (market.name || market.symbol || '');
    var route = getInstrumentRoute(market.id || market.symbol);
    if (route) label.href = route;
    header.appendChild(label);

    var symSpan = document.createElement('span'); symSpan.className = 'market-panel__symbol'; symSpan.textContent = (market.providerSymbol || market.symbol || '').replace(/:/g,' ');
    header.appendChild(symSpan);

    var delta = document.createElement('span'); delta.className = 'market-panel__delta';
    var change = market.change;
    var changePercent = market.changePercent;
    if ((change === undefined || change === null) && market.price != null && market.previousClose != null){
      change = market.price - market.previousClose;
    }
    if ((changePercent === undefined || changePercent === null) && change != null && market.previousClose != null && market.previousClose !== 0){
      changePercent = (change / market.previousClose) * 100;
    }
    if (change != null){
      var sign = change > 0 ? '+' : (change < 0 ? '−' : '');
      delta.textContent = sign + (changePercent != null ? (Math.abs(changePercent).toFixed(2) + '%') : (Math.abs(change).toFixed(2)));
      if (change > 0) delta.classList.add('market-panel__delta--positive');
      else if (change < 0) delta.classList.add('market-panel__delta--negative');
    }

    header.appendChild(delta);
    container.appendChild(header);

    var val = document.createElement('div'); val.className = 'market-panel__value';
    val.textContent = market.price != null ? formatNumberForInstrument(market.symbol || market.id, market.price) : '-';
    container.appendChild(val);

    var detailRow = document.createElement('div'); detailRow.className = 'market-panel__details';
    var prevClose = document.createElement('span'); prevClose.className = 'market-panel__stat';
    prevClose.textContent = 'Prev ' + (market.previousClose != null ? formatNumberForInstrument(market.symbol || market.id, market.previousClose) : '-');
    detailRow.appendChild(prevClose);

    var changeValue = document.createElement('span'); changeValue.className = 'market-panel__stat';
    if (change != null){
      var signed = change > 0 ? '+' : (change < 0 ? '−' : '');
      changeValue.textContent = 'Δ ' + signed + Math.abs(change).toFixed(change > 0 && (market.symbol || market.id) === 'USDJPY' ? 3 : 2);
      changeValue.classList.toggle('market-panel__stat--positive', change > 0);
      changeValue.classList.toggle('market-panel__stat--negative', change < 0);
    } else {
      changeValue.textContent = 'Δ -';
    }
    detailRow.appendChild(changeValue);

    var pctValue = document.createElement('span'); pctValue.className = 'market-panel__stat';
    if (changePercent != null){
      var signedPercent = changePercent > 0 ? '+' : (changePercent < 0 ? '−' : '');
      pctValue.textContent = 'Chg ' + signedPercent + Math.abs(changePercent).toFixed(2) + '%';
      pctValue.classList.toggle('market-panel__stat--positive', changePercent > 0);
      pctValue.classList.toggle('market-panel__stat--negative', changePercent < 0);
    } else {
      pctValue.textContent = 'Chg -';
    }
    detailRow.appendChild(pctValue);
    container.appendChild(detailRow);

    var meta = document.createElement('p'); meta.className = 'market-panel__meta';
    var tsText = '';
    if (market.timestamp){
      try{
        var d = new Date(market.timestamp);
        if (!isNaN(d)){
            var freshness = isStaleMarketData(market) ? 'Last known · ' : '';
            tsText = freshness + (/^\d{4}-\d{2}-\d{2}$/.test(String(market.timestamp))
              ? 'Provider date ' + market.timestamp
              : 'Updated ' + d.toUTCString().replace('GMT','UTC'));
          }
      }catch(e){ /* ignore */ }
    }
    if (!tsText) tsText = 'Provider timestamp unavailable';

    meta.textContent = (market.marketStatus ? (market.marketStatus + ' · ') : '') + (tsText || '');
    container.appendChild(meta);
  }

  function renderAllLoading(){
    var panels = grid.querySelectorAll('.market-panel');
    panels.forEach(function(p){
      var id = p.getAttribute('data-id');
      var cfg = MARKETS.find(function(m){ return m.id === id; });
      createLoadingCard(p, cfg ? cfg.display : id);
    });
  }

  function renderAllErrors(){
    var panels = grid.querySelectorAll('.market-panel');
    panels.forEach(function(p){
      var id = p.getAttribute('data-id');
      var cfg = MARKETS.find(function(m){ return m.id === id; });
      createErrorCard(p, cfg ? cfg.display : id);
    });
  }

  function normalizeMarketKey(value){
    if (!value && value !== 0) return '';
    return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function getInstrumentRoute(id){
    var routes = {
      EURUSD: '/markets/eurusd',
      GBPUSD: '/markets/gbpusd',
      AUDUSD: '/markets/audusd',
      NZDUSD: '/markets/nzdusd',
      USDJPY: '/markets/usdjpy',
      USDCHF: '/markets/usdchf',
      USDCAD: '/markets/usdcad',
      USDZAR: '/markets/usdzar',
      XAUUSD: '/markets/gold',
      USOIL: '/markets/us-oil',
      USDIndex: '/markets/us-dollar-index',
      BTCUSD: '/markets/btcusd'
    };
    var normalized = String(id || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normalized === 'USDINDEX') normalized = 'USDIndex';
    if (normalized === 'USOIL') normalized = 'USOIL';
    if (normalized === 'XAUUSD') normalized = 'XAUUSD';
    if (normalized === 'BTCUSD') normalized = 'BTCUSD';
    return routes[normalized] || null;
  }

  function isStaleMarketData(market){
    if (!market || !market.timestamp) return false;
    var timestamp = Date.parse(market.timestamp);
    return !isFinite(timestamp) || Date.now() - timestamp > 24 * 60 * 60 * 1000;
  }

  function applyData(markets){
    // markets: array of normalized objects
    lastSuccessfulFetchAt = Date.now();
    var map = {};
    markets.forEach(function(m){
      var key = normalizeMarketKey((m && (m.id || m.symbol)) || '');
      if (key) map[key] = m;
    });
    var missingIds = requestedIds.filter(function(id){
      var market = map[normalizeMarketKey(id)];
      return !market || market.price == null || !isFinite(Number(market.price));
    });

    var panels = grid.querySelectorAll('.market-panel');
    panels.forEach(function(p){
      var id = p.getAttribute('data-id');
      var normalizedId = normalizeMarketKey(id);
      var market = map[normalizedId];
      var cfg = MARKETS.find(function(m){ return m.id === id; });
      if (market && market.price != null && isFinite(Number(market.price))){
        // preserve the normalized backend payload while filling any missing client-side fields
        market.id = market.id || id;
        market.symbol = market.symbol || id;
        market.name = market.name || (cfg ? cfg.display : id);
        renderMarketCard(p, market);
      } else {
        createErrorCard(p, cfg ? cfg.display : id);
      }
    });

    if (disclosure){
      disclosure.textContent = missingIds.length
        ? MARKET_DISCLOSURE + ' · ' + missingIds.length + ' instrument(s) unavailable; retry scheduled'
        : MARKET_DISCLOSURE + ' · Last checked: ' + new Date(lastSuccessfulFetchAt).toUTCString().replace('GMT','UTC');
    }

    renderForexTable(map);
    renderMarketMovers(map);
    renderMarketStatus(map);
    document.dispatchEvent(new CustomEvent('economiclab:market-data-updated', { detail: markets }));
    if (missingIds.length){
      console.warn('Market data response missing usable prices', missingIds);
    }
    return missingIds.length === 0;
  }

  function renderForexTable(map){
    var body = document.getElementById('forex-table-body');
    if (!body) return;
    var ids = body.dataset.marketTable === 'all'
      ? requestedIds
      : ['EURUSD','GBPUSD','AUDUSD','NZDUSD','USDJPY','USDCHF','USDCAD'];
    body.innerHTML = '';

    ids.forEach(function(id){
      var market = map[normalizeMarketKey(id)];
      var config = MARKETS.find(function(item){ return item.id === id; });
      var row = document.createElement('tr');
      row.dataset.marketId = id;
      row.dataset.assetClass = ['EURUSD','GBPUSD','AUDUSD','NZDUSD','USDJPY','USDCHF','USDCAD','USDZAR'].indexOf(id) >= 0
        ? 'forex'
        : (id === 'XAUUSD' || id === 'USOIL' ? 'commodities' : (id === 'BTCUSD' ? 'crypto' : 'indices'));
      var pair = document.createElement('td');
      var pairLink = document.createElement('a');
      pairLink.textContent = config ? config.display : (market ? market.name || id : id);
      var route = getInstrumentRoute(id);
      pairLink.href = route || '/markets';
      pair.appendChild(pairLink);
      var price = document.createElement('td');
      var hasPrice = market && market.price != null && isFinite(Number(market.price));
      price.textContent = hasPrice ? formatNumberForInstrument(id, market.price) : '-';
      var change = document.createElement('td');
      var changePercent = document.createElement('td');
      var status = document.createElement('td');

      if (hasPrice){
        var delta = market.change;
        var deltaPct = market.changePercent;
        if ((delta === undefined || delta === null) && market.price != null && market.previousClose != null){
          delta = market.price - market.previousClose;
        }
        if ((deltaPct === undefined || deltaPct === null) && delta != null && market.previousClose != null && market.previousClose !== 0){
          deltaPct = (delta / market.previousClose) * 100;
        }

        change.textContent = delta != null ? (delta > 0 ? '+' : (delta < 0 ? '−' : '')) + Math.abs(delta).toFixed(id === 'USDJPY' ? 3 : 5) : '-';
        change.classList.toggle('market-panel__stat--positive', delta > 0);
        change.classList.toggle('market-panel__stat--negative', delta < 0);

        changePercent.textContent = deltaPct != null ? (deltaPct > 0 ? '+' : (deltaPct < 0 ? '−' : '')) + Math.abs(deltaPct).toFixed(2) + '%' : '-';
        changePercent.classList.toggle('market-panel__stat--positive', deltaPct > 0);
        changePercent.classList.toggle('market-panel__stat--negative', deltaPct < 0);

        status.textContent = isStaleMarketData(market) ? 'LAST KNOWN' : (market.marketStatus || 'N/A');
      } else {
        change.textContent = '-';
        changePercent.textContent = '-';
        status.textContent = 'UNAVAILABLE';
      }

      row.appendChild(pair);
      row.appendChild(price);
      row.appendChild(change);
      row.appendChild(changePercent);
      row.appendChild(status);
      body.appendChild(row);
    });

    var filter = document.querySelector('[data-market-filter]');
    var categoryFilter = document.querySelector('[data-market-category]');
    function applyMarketFilters() {
      var query = filter ? filter.value.trim().toLowerCase() : '';
      var selectedCategory = categoryFilter ? categoryFilter.value : 'all';
      body.querySelectorAll('tr[data-market-id]').forEach(function(row) {
        var matchesQuery = row.textContent.toLowerCase().includes(query);
        var matchesCategory = selectedCategory === 'all' || row.dataset.assetClass === selectedCategory;
        row.hidden = !matchesQuery || !matchesCategory;
      });
    }
    if (filter && !filter.dataset.bound) {
      filter.dataset.bound = 'true';
      filter.addEventListener('input', applyMarketFilters);
    }
    if (categoryFilter && !categoryFilter.dataset.bound) {
      categoryFilter.dataset.bound = 'true';
      categoryFilter.addEventListener('change', applyMarketFilters);
    }
    if (filter || categoryFilter) applyMarketFilters();
  }

  function renderMarketStatus(map){
    var categories = {
      'status-forex': ['EURUSD','GBPUSD','AUDUSD','NZDUSD','USDJPY','USDCHF','USDCAD'],
      'status-us': ['USDIndex'],
      'status-commodities': ['XAUUSD','USOIL'],
      'status-crypto': ['BTCUSD']
    };

    Object.keys(categories).forEach(function(sectionId){
      var element = document.getElementById(sectionId);
      if (!element) return;
      var markets = categories[sectionId].map(function(id){ return map[normalizeMarketKey(id)]; }).filter(function(m){
        return m && m.price != null && isFinite(Number(m.price));
      });
      if (!markets.length){
        element.textContent = 'DATA UNAVAILABLE';
        return;
      }

      if (markets.some(function(m){ return String(m.marketStatus || '').toUpperCase() === 'OPEN'; })){
        element.textContent = 'OPEN';
      } else if (markets.some(function(m){ return String(m.marketStatus || '').toUpperCase() === 'CLOSED'; })){
        element.textContent = 'CLOSED';
      } else {
        element.textContent = 'DATA AVAILABLE';
      }
    });
  }

  function renderMarketMovers(map){
    var markets = Object.keys(map).map(function(key){ return map[key]; }).filter(function(m){ return m && m.price != null; });
    var valid = markets.map(function(m){
      var deltaPct = m.changePercent;
      var delta = m.change;
      if ((deltaPct === undefined || deltaPct === null) && delta != null && m.previousClose != null && m.previousClose !== 0){
        deltaPct = (delta / m.previousClose) * 100;
      }
      if ((deltaPct === undefined || deltaPct === null) && m.price != null && m.previousClose != null && m.previousClose !== 0){
        deltaPct = ((m.price - m.previousClose) / m.previousClose) * 100;
      }
      return Object.assign({}, m, { changePercent: deltaPct });
    }).filter(function(m){ return m.changePercent != null && !isNaN(m.changePercent); });

    var gainers = valid.slice().sort(function(a,b){ return b.changePercent - a.changePercent; }).slice(0, 4);
    var losers = valid.slice().sort(function(a,b){ return a.changePercent - b.changePercent; }).slice(0, 4);

    function renderList(elementId, items, emptyText){
      var container = document.getElementById(elementId);
      if (!container) return;
      container.innerHTML = '';
      if (!items.length){
        var li = document.createElement('li');
        li.textContent = emptyText;
        container.appendChild(li);
        return;
      }
      items.forEach(function(m){
        var li = document.createElement('li');
        var label = document.createElement('strong');
        label.textContent = m.name || m.symbol || '';
        var route = getInstrumentRoute(m.id || m.symbol);
        if (route){
          var labelLink = document.createElement('a');
          labelLink.href = route;
          labelLink.textContent = label.textContent;
          label.replaceWith(labelLink);
          label = labelLink;
        }
        var value = document.createElement('span');
        var sign = m.changePercent > 0 ? '+' : (m.changePercent < 0 ? '−' : '');
        value.textContent = sign + Math.abs(m.changePercent).toFixed(2) + '%';
        value.className = m.changePercent > 0 ? 'market-panel__stat--positive' : (m.changePercent < 0 ? 'market-panel__stat--negative' : '');
        li.appendChild(label);
        li.appendChild(value);
        container.appendChild(li);
      });
    }

    renderList('movers-gainers', gainers, 'Not enough data to identify gainers');
    renderList('movers-losers', losers, 'Not enough data to identify losers');
  }

  function handleFetchError(err, status){
    console.error('Market data fetch error', err, status);
    backoffMultiplier = Math.min(backoffMultiplier * 2, 16);
    if (disclosure){
      disclosure.textContent = lastSuccessfulFetchAt
        ? MARKET_DISCLOSURE + ' · Refresh failed; showing last-known prices'
        : MARKET_DISCLOSURE + ' · Market data temporarily unavailable';
    }
    if (!lastSuccessfulFetchAt){
      renderAllErrors();
    }
    document.dispatchEvent(new CustomEvent('economiclab:market-data-error', { detail: { status: status || null } }));
    scheduleRefreshWithBackoff();
  }

  function scheduleRefreshWithBackoff(){
    if (refreshTimer) clearTimeout(refreshTimer);
    var interval = Math.min(MARKET_REFRESH_INTERVAL * backoffMultiplier, 30 * 60 * 1000); // cap 30m
    refreshTimer = setTimeout(fetchAndRender, interval);
  }

  function fetchAndRender(){
    if (!MARKET_DATA_ENDPOINT){
      renderAllErrors();
      return;
    }
    if (requestInProgress) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    requestInProgress = true;

    if (!lastSuccessfulFetchAt) renderAllLoading();

    var ids = (Array.isArray(requestedIds) && requestedIds.length)
      ? requestedIds
      : MARKETS.map(function(m){ return m.id; });
    var batches = [];
    for (var i = 0; i < ids.length; i += PROVIDER_SYMBOL_BATCH_SIZE){
      batches.push(ids.slice(i, i + PROVIDER_SYMBOL_BATCH_SIZE));
    }
    var receivedMarkets = [];

    function fetchBatch(index){
      var url = MARKET_DATA_ENDPOINT + (MARKET_DATA_ENDPOINT.indexOf('?') === -1 ? '?' : '&') +
        'symbols=' + encodeURIComponent(batches[index].join(','));
      fetch(url, {headers: {'Accept': 'application/json'}}).then(function(res){
        if (!res.ok){
          var error = new Error('HTTP ' + res.status);
          error.status = res.status;
          throw error;
        }
        return res.json();
      }).then(function(json){
        if (!Array.isArray(json)) throw new Error('Invalid market data response format');
        receivedMarkets = receivedMarkets.concat(json);
        var complete = applyData(receivedMarkets);

        if (index + 1 < batches.length){
          requestInProgress = false;
          refreshTimer = setTimeout(function(){
            refreshTimer = null;
            if (document.hidden) return;
            requestInProgress = true;
            fetchBatch(index + 1);
          }, PROVIDER_BATCH_DELAY);
          return;
        }

        requestInProgress = false;
        if (complete){
          backoffMultiplier = 1;
          refreshTimer = setTimeout(fetchAndRender, MARKET_REFRESH_INTERVAL);
        } else {
          backoffMultiplier = Math.min(backoffMultiplier * 2, 16);
          scheduleRefreshWithBackoff();
        }
      }).catch(function(error){
        requestInProgress = false;
        handleFetchError(error, error.status || null);
      });
    }

    fetchBatch(0);
  }

  function init(){
    var configuredSymbols = grid.dataset.marketSymbols;
    if (configuredSymbols){
      var supportedByKey = {};
      SUPPORTED_IDS.forEach(function(id){
        supportedByKey[normalizeMarketKey(id)] = id;
      });
      var requestedKeys = configuredSymbols.split(',').map(function(id){
        return normalizeMarketKey(id);
      }).filter(Boolean);
      var unsupportedKeys = requestedKeys.filter(function(key){
        return !supportedByKey[key];
      });
      if (unsupportedKeys.length){
        console.error('market-data: unsupported configured market symbols', unsupportedKeys);
      }
      requestedIds = requestedKeys.filter(function(key, index){
        return supportedByKey[key] && requestedKeys.indexOf(key) === index;
      }).map(function(key){
        return supportedByKey[key];
      });
    }

    // Initialize UI
    var panels = grid.querySelectorAll('.market-panel');
    panels.forEach(function(p){
      var id = p.getAttribute('data-id');
      var cfg = MARKETS.find(function(m){ return m.id === id; });
      createLoadingCard(p, cfg ? cfg.display : id);
    });

    if (!requestedIds.length){
      console.error('market-data: no supported market symbols are configured');
      renderAllErrors();
      return;
    }

    // Fetch immediately
    fetchAndRender();

    // Pause refresh when page hidden
    document.addEventListener('visibilitychange', function(){
      if (document.hidden){
        if (refreshTimer) clearTimeout(refreshTimer);
      } else {
        // resume immediate fetch
        fetchAndRender();
      }
    });
  }

  if (!grid){
    console.warn('market-data: live market grid not found');
  } else {
    // Defer init to DOMContentLoaded if needed
    if (document.readyState === 'loading'){
      document.addEventListener('DOMContentLoaded', init);
    } else init();
  }

  // Expose config for debugging
  window.ExMarketsMarketData = {
    _MARKET_DATA_ENDPOINT: function(){ return MARKET_DATA_ENDPOINT; },
    setEndpoint: function(url){ MARKET_DATA_ENDPOINT = url; fetchAndRender(); }
  };
})();
