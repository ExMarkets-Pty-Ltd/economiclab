/* Shared navigation and search for the EconomicLab public site. */
(function () {
  'use strict';

  if (!document.querySelector('link[data-site-shell-styles]')) {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/assets/css/terminal.css';
    stylesheet.dataset.siteShellStyles = 'true';
    document.head.appendChild(stylesheet);
  }

  const destinations = [
    { label: 'Home', href: '/' },
    { label: 'Forums', href: '/forums' },
    { label: 'Trades', href: '/trades' },
    { label: 'News', href: '/news', aliases: ['/blog', '/insights'] },
    { label: 'Calendar', href: '/calendar', aliases: ['/data/calendars/economics', '/economic-calendar.html'] },
    { label: 'Market', href: '/markets', aliases: ['/market-data'] },
    { label: 'Brokers', href: '/brokers/', aliases: ['/brokers'] },
    { label: 'Analysis', href: '/analysis' },
    { label: 'Education', href: '/education' },
    { label: 'Economic data', href: '/data' },
    { label: 'Charts', href: '/tradingview' },
    { label: 'About', href: '/about' },
    { label: 'Contact', href: '/contact' }
  ];

  const primaryDestinations = destinations.filter(function (item) {
    return ['Forums', 'Trades', 'News', 'Calendar', 'Market', 'Brokers'].includes(item.label);
  });

  function icon(name) {
    const paths = {
      bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      search: '<circle cx="10.8" cy="10.8" r="6.4"/><path d="m15.5 15.5 5 5"/>',
      user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21c.5-4 3-6 7-6s6.5 2 7 6"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + paths[name] + '</svg>';
  }

  function navigationIcon(name) {
    const paths = {
      Forums: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
      Trades: '<path d="M4 19V9h3v10M10 19V5h3v14M16 19v-7h3v7"/>',
      News: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 11h8M8 14h5"/>',
      Calendar: '<rect x="4" y="5" width="16" height="15" rx="1"/><path d="M8 3v4M16 3v4M4 10h16"/>',
      Market: '<path d="M3 19h18"/><path d="m5 15 4-4 3 2 6-7"/><path d="M15 6h3v3"/>',
      Brokers: '<path d="M4 20V8l8-4 8 4v12z"/><path d="M8 10v2M12 10v2M16 10v2M8 15v2M12 15v2M16 15v2"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + paths[name] + '</svg>';
  }

  function searchIcon() {
    return icon('search');
  }

  let publicAuthClientPromise;
  function loadPublicAuthScript(source, marker) {
    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[' + marker + ']');
      if (existing) {
        if (existing.dataset.loaded === 'true') return resolve();
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = source;
      script.setAttribute(marker, '');
      script.addEventListener('load', function () {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', reject, { once: true });
      document.head.appendChild(script);
    });
  }

  function getPublicAuthClient() {
    if (!publicAuthClientPromise) {
      publicAuthClientPromise = (async function () {
        if (!window.ECONOMICLAB_PUBLIC_AUTH_CONFIG) {
          await loadPublicAuthScript('/assets/js/public-auth-config.js', 'data-public-auth-config');
        }
        if (!window.EconomicLabPublicAuth) {
          await loadPublicAuthScript('/assets/js/public-auth.js', 'data-public-auth-client');
        }
        return window.EconomicLabPublicAuth.getClient();
      })();
    }
    return publicAuthClientPromise;
  }

  function updateAccountLinks(header, session) {
    const signedIn = Boolean(session && session.user && session.user.email_confirmed_at);
    const registrationEnabled = window.ECONOMICLAB_PUBLIC_AUTH_CONFIG?.registrationEnabled === true;
    header.querySelectorAll('[data-public-auth-register]').forEach(function (link) {
      link.hidden = signedIn || !registrationEnabled;
    });
    header.querySelectorAll('[data-public-auth-login]').forEach(function (link) {
      link.hidden = signedIn;
    });
    header.querySelectorAll('[data-public-auth-account], [data-public-auth-logout]').forEach(function (link) {
      link.hidden = !signedIn;
    });
  }

  function initializePublicAccountLinks(header) {
    const logoutButtons = header.querySelectorAll('[data-public-auth-logout]');
    logoutButtons.forEach(function (button) {
      button.addEventListener('click', async function (event) {
        event.preventDefault();
        button.disabled = true;
        try {
          const client = await getPublicAuthClient();
          const result = await client.auth.signOut();
          if (result.error) throw result.error;
          window.location.assign('/login/');
        } catch (error) {
          console.error('Public website sign-out could not be completed.');
          button.disabled = false;
        }
      });
    });

    getPublicAuthClient().then(function (client) {
      return client.auth.getSession().then(function (result) {
        if (result.error) throw result.error;
        updateAccountLinks(header, result.data.session);
        client.auth.onAuthStateChange(function (_event, session) {
          updateAccountLinks(header, session);
        });
      });
    }).catch(function () {
      updateAccountLinks(header, null);
    });
  }

  function renderNavigation() {
    let header = document.querySelector('.site-nav');
    if (!header) {
      header = document.createElement('header');
      header.className = 'site-nav';
      header.setAttribute('role', 'banner');
      document.body.insertBefore(header, document.body.firstChild);
    }

    function renderLink(item, className) {
      return '<a class="' + className + '" href="' + item.href + '">' + item.label + '</a>';
    }

    function renderPrimaryLink(item) {
      const label = item.label === 'Market'
        ? '<span class="site-nav__label-desktop">Market</span><span class="site-nav__label-mobile">Markets</span>'
        : '<span>' + item.label + '</span>';
      return '<a class="site-nav__link" href="' + item.href + '">' +
        navigationIcon(item.label) + label + '</a>';
    }

    header.innerHTML =
      '<div class="site-nav__toolbar">' +
        '<div class="site-container site-nav__toolbar-inner">' +
          '<div class="site-nav__logo-section">' +
            '<div class="site-nav__identity">' +
              '<button class="site-nav__icon-button site-nav__toggle" type="button" data-nav-toggle aria-expanded="false" aria-controls="site-navigation-drawer" aria-label="Open navigation menu">' +
                '<span class="site-nav__menu-icon" aria-hidden="true"><i></i><i></i><i></i></span>' +
              '</button>' +
              '<a class="site-nav__brand" href="/" aria-label="EconomicLab home">' +
                '<img src="/assets/images/ExMarkets White Transparent logo.png" alt="EconomicLab" />' +
              '</a>' +
            '</div>' +
          '</div>' +
          '<nav class="site-nav__subnav" aria-label="Primary navigation">' +
            '<div class="site-nav__subnav-inner">' +
              primaryDestinations.map(renderPrimaryLink).join('') +
            '</div>' +
          '</nav>' +
          '<div class="site-nav__actions" role="group" aria-label="Site tools">' +
            '<button class="site-nav__utility site-nav__notification" type="button" data-notifications aria-label="Notifications" title="Notifications">' + icon('bell') + '</button>' +
            '<a class="site-nav__utility site-nav__clock-link" href="/calendar" aria-label="Open economic calendar; market session clock unavailable" title="Market session clock unavailable · Open the economic calendar">' +
              icon('clock') + '<time data-local-time>--:--</time>' +
            '</a>' +
            '<button class="site-nav__utility site-nav__search-btn" type="button" aria-label="Search EconomicLab" title="Search">' +
              searchIcon() + '<span class="site-nav__utility-label">Search</span>' +
            '</button>' +
            '<a class="site-nav__account-action site-nav__create" data-public-auth-register href="/register/" hidden>Create Account</a>' +
            '<a class="site-nav__account-action site-nav__login" data-public-auth-login href="/login/" aria-label="Login to EconomicLab public website">' +
              icon('user') + '<span>Login</span>' +
            '</a>' +
            '<a class="site-nav__account-action site-nav__account" data-public-auth-account href="/account/" aria-label="Your public website account" hidden>' +
              icon('user') + '<span>Account</span>' +
            '</a>' +
            '<button class="site-nav__account-action site-nav__logout" data-public-auth-logout type="button" hidden>Log out</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<nav class="site-nav__drawer" id="site-navigation-drawer" aria-label="All EconomicLab sections" hidden>' +
        '<div class="site-container site-nav__drawer-inner">' +
          destinations.map(function (item) { return renderLink(item, 'site-nav__drawer-link'); }).join('') +
          '<a class="site-nav__drawer-link" data-public-auth-register href="/register/" hidden>Create account</a>' +
          '<a class="site-nav__drawer-link" data-public-auth-login href="/login/">Login</a>' +
          '<a class="site-nav__drawer-link" data-public-auth-account href="/account/" hidden>Account</a>' +
          '<button class="site-nav__drawer-link site-nav__drawer-logout" data-public-auth-logout type="button" hidden>Log out</button>' +
        '</div>' +
      '</nav>';

    const currentPath = window.location.pathname.replace(/index\.html$/, '').replace(/\/+$/, '') || '/';
    header.querySelectorAll('.site-nav__link[href], .site-nav__drawer-link[href]').forEach(function (link) {
      const item = destinations.find(function (destination) {
        return destination.href === link.getAttribute('href');
      });
      if (!item) {
        return;
      }

      const aliases = (item.aliases || []).map(function (path) {
        return path.replace(/\/+$/, '');
      });
      const isMarketSection = item.href === '/markets' &&
        (currentPath === '/markets' || currentPath.startsWith('/markets/'));
      const destinationPath = item.href.replace(/\/+$/, '') || '/';
      if (isMarketSection || currentPath === destinationPath || aliases.includes(currentPath) ||
          (destinationPath !== '/' && currentPath.startsWith(destinationPath + '/'))) {
        link.setAttribute('aria-current', 'page');
      }
    });

    const toggle = header.querySelector('[data-nav-toggle]');
    const drawer = header.querySelector('#site-navigation-drawer');
    function closeDrawer() {
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open navigation menu');
      drawer.hidden = true;
      header.classList.remove('is-menu-open');
    }

    toggle.addEventListener('click', function () {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      toggle.setAttribute('aria-label', expanded ? 'Open navigation menu' : 'Close navigation menu');
      drawer.hidden = expanded;
      header.classList.toggle('is-menu-open', !expanded);
    });

    drawer.addEventListener('click', function (event) {
      if (event.target.closest('a[href]')) closeDrawer();
    });
    document.addEventListener('click', function (event) {
      if (!header.contains(event.target) && header.classList.contains('is-menu-open')) closeDrawer();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && header.classList.contains('is-menu-open')) closeDrawer();
    });

    initializePublicAccountLinks(header);
  }

  const pageMain = document.querySelector('main');
  if (pageMain) {
    pageMain.classList.add('terminal-page');
  }

  renderNavigation();

  const tradingSessionsScript = document.createElement('script');
  tradingSessionsScript.src = '/assets/js/live-trading-sessions.js';
  tradingSessionsScript.addEventListener('error', function () {
    console.error('Unable to load the live trading sessions component');
  }, { once: true });
  document.head.appendChild(tradingSessionsScript);

  function updateLocalTime() {
    const time = document.querySelector('[data-local-time]');
    if (!time) return;
    const now = new Date();
    time.dateTime = now.toISOString();
    time.textContent = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit'
    }).format(now).replace(/\s/g, '').toLowerCase();
  }

  updateLocalTime();
  window.setInterval(updateLocalTime, 60 * 1000);

  const searchDialog = document.createElement('dialog');
  searchDialog.className = 'site-search-dialog';
  searchDialog.setAttribute('aria-labelledby', 'site-search-title');
  searchDialog.innerHTML =
    '<div class="site-search-dialog__form">' +
      '<div class="site-search-dialog__heading">' +
        '<label id="site-search-title" for="site-search-input">Search EconomicLab</label>' +
        '<button type="button" data-search-close aria-label="Close search">Close</button>' +
      '</div>' +
      '<input id="site-search-input" type="search" autocomplete="off" placeholder="Search pages" />' +
      '<p class="site-search-dialog__status" role="status">Type to search EconomicLab pages.</p>' +
      '<ul class="site-search-dialog__results"></ul>' +
    '</div>';
  document.body.appendChild(searchDialog);

  const searchInput = searchDialog.querySelector('#site-search-input');
  const searchStatus = searchDialog.querySelector('.site-search-dialog__status');
  const searchResults = searchDialog.querySelector('.site-search-dialog__results');
  let searchIndex;
  let searchIndexRequest;

  function getPageLabel(path) {
    const segments = path.split('/').filter(Boolean);
    if (!segments.length) {
      return 'Home';
    }
    return segments[segments.length - 1]
      .replace(/\.html$/, '')
      .split('-')
      .map(function (part) {
        return part.toUpperCase() === part ? part : part.charAt(0).toUpperCase() + part.slice(1);
      })
      .join(' ');
  }

  function loadSearchIndex() {
    if (searchIndex) {
      return Promise.resolve(searchIndex);
    }
    if (!searchIndexRequest) {
      searchIndexRequest = fetch('/sitemap.xml').then(function (response) {
        if (!response.ok) {
          throw new Error('Search index request failed with HTTP ' + response.status);
        }
        return response.text();
      }).then(function (xml) {
        const sitemap = new DOMParser().parseFromString(xml, 'application/xml');
        if (sitemap.querySelector('parsererror')) {
          throw new Error('Search index sitemap is invalid XML');
        }
        searchIndex = Array.from(sitemap.querySelectorAll('loc')).map(function (location) {
          const url = new URL(location.textContent, window.location.origin);
          if (url.hostname !== window.location.hostname &&
              url.hostname !== 'economiclab.co.za' &&
              url.hostname !== 'www.economiclab.co.za') {
            return null;
          }
          return { href: url.pathname, label: getPageLabel(url.pathname) };
        }).filter(Boolean);
        return searchIndex;
      }).catch(function (error) {
        searchIndexRequest = null;
        throw error;
      });
    }
    return searchIndexRequest;
  }

  function renderSearchResults(query) {
    searchResults.replaceChildren();
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) {
      searchStatus.textContent = 'Type to search EconomicLab pages.';
      return;
    }

    loadSearchIndex().then(function (pages) {
      const matches = pages.filter(function (page) {
        return (page.label + ' ' + page.href).toLowerCase().includes(normalizedQuery);
      }).slice(0, 10);
      matches.forEach(function (page) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = page.href;
        link.textContent = page.label;
        item.appendChild(link);
        searchResults.appendChild(item);
      });
      searchStatus.textContent = matches.length ? matches.length + ' matching pages' : 'No matching pages found.';
    }).catch(function (error) {
      console.error('Unable to load site search index', error);
      searchStatus.textContent = 'Search is temporarily unavailable. Please try again.';
    });
  }

  document.querySelector('.site-nav__search-btn').addEventListener('click', function () {
    searchDialog.showModal();
    searchInput.focus();
    renderSearchResults(searchInput.value);
  });
  searchDialog.querySelector('[data-search-close]').addEventListener('click', function () {
    searchDialog.close();
  });
  searchInput.addEventListener('input', function () {
    renderSearchResults(searchInput.value);
  });

  const notificationsDialog = document.createElement('dialog');
  notificationsDialog.className = 'site-search-dialog site-notifications-dialog';
  notificationsDialog.setAttribute('aria-labelledby', 'site-notifications-title');
  notificationsDialog.innerHTML =
    '<div class="site-search-dialog__form">' +
      '<div class="site-search-dialog__heading">' +
        '<strong id="site-notifications-title">Notifications</strong>' +
        '<button type="button" data-notifications-close aria-label="Close notifications">Close</button>' +
      '</div>' +
      '<p>Notifications are not available on the public website yet. No account or alert feed is connected.</p>' +
    '</div>';
  document.body.appendChild(notificationsDialog);
  document.querySelector('[data-notifications]').addEventListener('click', function () {
    notificationsDialog.showModal();
  });
  notificationsDialog.querySelector('[data-notifications-close]').addEventListener('click', function () {
    notificationsDialog.close();
  });

  document.querySelectorAll('[data-scroll-to]').forEach(function (link) {
    link.addEventListener('click', function (event) {
      const target = document.getElementById(link.getAttribute('data-scroll-to'));
      if (!target) {
        return;
      }
      event.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
})();
