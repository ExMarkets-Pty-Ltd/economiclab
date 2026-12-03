(function () {
  'use strict';

  var instruments = {
    eurusd: { id: 'EURUSD', symbol: 'FX:EURUSD', name: 'EUR/USD', category: 'Forex major', description: 'Euro to US dollar exchange rate.', overview: 'EUR/USD is the euro against the US dollar and is one of the most widely traded currency pairs. Its value reflects relative euro-area and US economic conditions, monetary policy and market risk sentiment.' },
    gbpusd: { id: 'GBPUSD', symbol: 'FX:GBPUSD', name: 'GBP/USD', category: 'Forex major', description: 'British pound to US dollar exchange rate.', overview: 'GBP/USD is the British pound against the US dollar. It reflects UK and US monetary policy, economic releases and currency-market positioning.' },
    audusd: { id: 'AUDUSD', symbol: 'FX:AUDUSD', name: 'AUD/USD', category: 'Forex major', description: 'Australian dollar to US dollar exchange rate.', overview: 'AUD/USD is the Australian dollar against the US dollar. It can be sensitive to commodity prices, Asian economic activity and differences in Australian and US interest-rate expectations.' },
    nzdusd: { id: 'NZDUSD', symbol: 'FX:NZDUSD', name: 'NZD/USD', category: 'Forex major', description: 'New Zealand dollar to US dollar exchange rate.', overview: 'NZD/USD is the New Zealand dollar against the US dollar. It is influenced by New Zealand monetary policy, commodity demand and market risk sentiment.' },
    usdjpy: { id: 'USDJPY', symbol: 'FX:USDJPY', name: 'USD/JPY', category: 'Forex major', description: 'US dollar to Japanese yen exchange rate.', overview: 'USD/JPY is the US dollar against the Japanese yen. It reflects US-Japan interest-rate differences, Japanese monetary policy and global risk sentiment.' },
    usdchf: { id: 'USDCHF', symbol: 'FX:USDCHF', name: 'USD/CHF', category: 'Forex major', description: 'US dollar to Swiss franc exchange rate.', overview: 'USD/CHF is the US dollar against the Swiss franc. It reflects US monetary conditions, Swiss policy and demand for relative currency safety.' },
    usdcad: { id: 'USDCAD', symbol: 'FX:USDCAD', name: 'USD/CAD', category: 'Forex major', description: 'US dollar to Canadian dollar exchange rate.', overview: 'USD/CAD is the US dollar against the Canadian dollar. It is commonly affected by crude-oil prices, US-Canada economic conditions and monetary-policy expectations.' },
    usdzar: { id: 'USDZAR', symbol: 'FX:USDZAR', name: 'USD/ZAR', category: 'Forex', description: 'US dollar to South African rand exchange rate.', overview: 'USD/ZAR is the US dollar against the South African rand. It reflects South African economic conditions, commodity demand and global risk sentiment.' },
    gold: { id: 'XAUUSD', symbol: 'TVC:GOLD', name: 'Gold', category: 'Commodity', description: 'Gold quoted in US dollars.', overview: 'Gold is a precious-metal commodity quoted in US dollars. Market prices can reflect inflation expectations, real yields, currency moves and safe-haven demand.' },
    'us-oil': { id: 'USOIL', symbol: 'TVC:USOIL', name: 'Crude Oil (WTI)', category: 'Commodity', description: 'US West Texas Intermediate crude-oil contract.', overview: 'WTI crude oil is a benchmark US light-sweet crude-oil contract. Prices reflect supply and demand, inventories, geopolitics and broader risk sentiment.' },
    'us-dollar-index': { id: 'USDIndex', symbol: 'TVC:DXY', name: 'US Dollar Index', category: 'Index', description: 'Index measuring the US dollar against major currencies.', overview: 'The US Dollar Index measures the dollar against a basket of major trading-partner currencies. It is often used as a reference for broad dollar strength.' },
    btcusd: { id: 'BTCUSD', symbol: 'CRYPTO:BTCUSD', name: 'Bitcoin', category: 'Cryptocurrency', description: 'Bitcoin quoted in US dollars.', overview: 'Bitcoin is a decentralized digital asset quoted in US dollars on supported venues. Provider coverage and market status vary by venue and feed.' }
  };

  var slug = window.location.pathname.replace(/\/+$/, '').split('/').pop().toLowerCase();
  var instrument = instruments[slug];
  function setText(id, value) {
    var element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  if (!instrument) {
    document.title = 'Instrument not found | EconomicLab';
    setText('instrument-category', 'Unsupported instrument');
    setText('instrument-name', 'Instrument not found');
    setText('instrument-description', 'This market route does not identify a supported instrument.');
    setText('instrument-overview', 'Choose a supported instrument from the Market Data page.');
    setText('instrument-status', 'Not found');
    setText('instrument-feed-status', 'Unavailable');
    setText('instrument-price', '-');
    var chart = document.getElementById('instrument-chart-container');
    if (chart) chart.innerHTML = '<p class="terminal-disclosure">No chart is shown because the instrument is not supported.</p>';
    return;
  }

  document.title = instrument.name + ' | EconomicLab';
  setText('instrument-category', instrument.category);
  setText('instrument-name', instrument.name);
  setText('instrument-description', instrument.description);
  setText('instrument-overview', instrument.overview);
  setText('instrument-status', 'Checking provider');
  setText('instrument-feed-status', 'Loading');
  var canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = 'https://economiclab.co.za/markets/' + slug;

  var chartContainer = document.getElementById('instrument-chart-container');
  if (chartContainer) {
    var chartScript = document.createElement('script');
    chartScript.src = 'https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js';
    chartScript.async = true;
    chartScript.innerHTML = JSON.stringify({
      symbols: [[instrument.name, instrument.symbol]],
      chartOnly: false,
      width: '100%',
      height: 420,
      locale: 'en',
      colorTheme: 'light',
      autosize: true,
      showVolume: false,
      showMA: false
    });
    chartContainer.innerHTML = '';
    chartContainer.appendChild(chartScript);
  }

  fetch('/.netlify/functions/market-data?symbols=' + encodeURIComponent(instrument.id), { headers: { Accept: 'application/json' } })
    .then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then(function (markets) {
      var desiredKey = String(instrument.id).toUpperCase().replace(/[^A-Z0-9]/g, '');
      var market = Array.isArray(markets) ? markets.find(function (item) {
        return String(item.id || item.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === desiredKey;
      }) : null;
      if (!market || market.price == null || !isFinite(Number(market.price))) {
        setText('instrument-status', 'Data unavailable');
        setText('instrument-feed-status', 'Unavailable');
        setText('instrument-timestamp', 'No verified current quote was returned by the provider.');
        return;
      }

      setText('instrument-price', Number(market.price).toLocaleString(undefined, { maximumFractionDigits: instrument.id === 'USDJPY' ? 3 : 5 }));
      setText('instrument-prev-close', market.previousClose == null ? '-' : Number(market.previousClose).toLocaleString(undefined, { maximumFractionDigits: instrument.id === 'USDJPY' ? 3 : 5 }));
      setText('instrument-bid', market.bid == null ? 'Unavailable' : Number(market.bid).toLocaleString(undefined, { maximumFractionDigits: 5 }));
      setText('instrument-ask', market.ask == null ? 'Unavailable' : Number(market.ask).toLocaleString(undefined, { maximumFractionDigits: 5 }));

      var change = market.change;
      var percent = market.changePercent;
      if ((change == null) && market.previousClose != null) change = Number(market.price) - Number(market.previousClose);
      if ((percent == null) && change != null && market.previousClose) percent = (change / Number(market.previousClose)) * 100;
      setText('instrument-change', change == null ? 'Change -' : 'Change ' + (change > 0 ? '+' : change < 0 ? '−' : '') + Math.abs(change).toFixed(instrument.id === 'USDJPY' ? 3 : 5));
      setText('instrument-change-percent', percent == null ? 'Change % -' : 'Change % ' + (percent > 0 ? '+' : percent < 0 ? '−' : '') + Math.abs(percent).toFixed(2) + '%');
      setText('instrument-status', market.marketStatus || 'Data available');
      setText('instrument-feed-status', 'Twelve Data proxy');
      setText('instrument-timestamp', market.timestamp ? 'Provider timestamp: ' + market.timestamp : 'Provider timestamp unavailable');
    })
    .catch(function () {
      setText('instrument-status', 'Data unavailable');
      setText('instrument-feed-status', 'Unavailable');
      setText('instrument-timestamp', 'The live market-data service is temporarily unavailable.');
    });
})();
