import { caseAliases } from "../.cloudflare-staging/case-aliases.mjs";

const permanentRedirects = new Map([
  ["/broker-comparison/", "/brokers/broker-comparison/"],
  ["/broker-comparison", "/brokers/broker-comparison/"],
  ["/brokers.html", "/brokers/"],
  ["/economic-calendar.html", "/calendar"],
  ["/data/calendars/economics", "/calendar"],
  ["/data/calendars/economics/", "/calendar"],
  ["/resources/calendars/economics", "/calendar"],
  ["/resources/calendars/economics/", "/calendar"],
  ["/markets/brokers", "/brokers/"],
  ["/markets/brokers/", "/brokers/"],
  ["/markets/brokers/index.html", "/brokers/"],
  ["/markets/broker-comparison", "/brokers/broker-comparison/"],
  ["/markets/broker-comparison/", "/brokers/broker-comparison/"],
  ["/markets/broker-comparison/index.html", "/brokers/broker-comparison/"],
  ["/trading/broker-comparison", "/brokers/broker-comparison/"],
  ["/trading/broker-comparison/", "/brokers/broker-comparison/"],
  ["/trading/broker-comparison/index.html", "/brokers/broker-comparison/"],
  ["/trading/brokers", "/brokers/"],
  ["/trading/brokers/", "/brokers/"],
  ["/trading/brokers/index.html", "/brokers/"],
  ["/trading", "/markets"],
  ["/trading/", "/markets"],
  ["/resources", "/data"],
  ["/resources/", "/data"],
  ["/blog", "/news"],
  ["/articles/article-template", "/analysis"],
]);

const anchorRedirects = [
  {
    path: "/trading/risk-management",
    prefix: "/trading/risk-management/",
    destination: "/markets/overview/#risk-management",
  },
  {
    path: "/trading/strategies",
    prefix: "/trading/strategies/",
    destination: "/markets/overview/#analysis-title",
  },
  {
    path: "/markets/risk-management",
    prefix: "/markets/risk-management/",
    destination: "/markets/overview/#risk-management",
  },
  {
    path: "/markets/strategies",
    prefix: "/markets/strategies/",
    destination: "/markets/overview/#analysis-title",
  },
];

const rewrites = new Map([
  ["/calendar", "/data/calendars/economics/index.html"],
  ["/forums", "/forums.html"],
  ["/trades", "/trades.html"],
  ["/news", "/news.html"],
  ["/analysis", "/analysis.html"],
  ["/market-data", "/markets.html"],
  ["/markets", "/markets.html"],
  ["/markets/", "/markets.html"],
  ["/data", "/data.html"],
  ["/data/", "/data.html"],
  ["/education", "/education.html"],
  ["/education/", "/education.html"],
  ["/insights", "/news.html"],
  ["/insights/", "/news.html"],
  ["/about", "/about.html"],
  ["/companies", "/companies.html"],
  ["/contact", "/contact.html"],
  ["/economy", "/economy.html"],
  ["/technology", "/technology.html"],
  ["/tradingview", "/tradingview.html"],
  ["/solutions", "/solutions/index.html"],
  ["/solutions/", "/solutions/index.html"],
  ["/about/cookies-policy", "/about/cookies-policy/index.html"],
  ["/about/cookies-policy/", "/about/cookies-policy/index.html"],
  ["/about/privacy-policy", "/about/privacy-policy/index.html"],
  ["/about/privacy-policy/", "/about/privacy-policy/index.html"],
  ["/about/disclaimer", "/about/disclaimer/index.html"],
  ["/about/disclaimer/", "/about/disclaimer/index.html"],
  ["/about/terms-of-use", "/about/terms-of-use/index.html"],
  ["/about/terms-of-use/", "/about/terms-of-use/index.html"],
]);

function redirectResponse(requestUrl, destination, status = 301) {
  const location = new URL(destination, requestUrl);
  location.search = requestUrl.search;
  return new Response(null, {
    status,
    headers: { Location: location.href },
  });
}

function rewriteRequest(request, pathname) {
  const target = new URL(request.url);
  target.pathname = pathname;
  return new Request(target, request);
}

function fetchAsset(request, assets) {
  const url = new URL(request.url);
  const hasTrailingSlash = url.pathname.endsWith("/");
  const lookupPath = hasTrailingSlash ? url.pathname.slice(0, -1) : url.pathname;
  const sourcePath = caseAliases.get(lookupPath);
  if (!sourcePath) return assets.fetch(request);

  return assets.fetch(
    rewriteRequest(request, sourcePath + (hasTrailingSlash ? "/" : "")),
  );
}

function findRedirect(pathname) {
  const exact = permanentRedirects.get(pathname);
  if (exact) return exact;

  for (const rule of anchorRedirects) {
    if (pathname === rule.path || pathname.startsWith(rule.prefix)) {
      return rule.destination;
    }
  }

  if (pathname.startsWith("/trading/")) {
    return "/markets/" + pathname.slice("/trading/".length);
  }
  if (pathname.startsWith("/resources/")) {
    return "/data/" + pathname.slice("/resources/".length);
  }
  return null;
}

async function fetchStaticAsset(request, assets) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const directPath = pathname === "/" ? "/index.html" : pathname;
  const directResponse = await fetchAsset(rewriteRequest(request, directPath), assets);
  if (directResponse.status !== 404) return directResponse;

  if (pathname.endsWith("/")) {
    const indexResponse = await fetchAsset(
      rewriteRequest(request, pathname + "index.html"),
      assets,
    );
    if (indexResponse.status !== 404) return indexResponse;
    return directResponse;
  }

  const indexResponse = await fetchAsset(
    rewriteRequest(request, pathname + "/index.html"),
    assets,
  );
  if (indexResponse.status !== 404) {
    return redirectResponse(url, pathname + "/" + url.search, 301);
  }

  return directResponse;
}

async function redirectCaseVariant(request, assets) {
  const url = new URL(request.url);
  const lowercasePath = url.pathname.toLowerCase();
  if (lowercasePath === url.pathname) return null;

  const lookupPath = lowercasePath.endsWith("/")
    ? lowercasePath.slice(0, -1)
    : lowercasePath;
  if (
    !caseAliases.has(lookupPath) &&
    !rewrites.has(lowercasePath) &&
    !findRedirect(lowercasePath)
  ) {
    return null;
  }

  if (rewrites.has(lowercasePath) || findRedirect(lowercasePath)) {
    return redirectResponse(url, lowercasePath);
  }

  const canonicalRequest = rewriteRequest(request, lowercasePath);
  const canonicalResponse = await fetchStaticAsset(canonicalRequest, assets);
  if (canonicalResponse.status === 404) return null;

  const canonicalLocation = canonicalResponse.headers.get("Location");
  if (canonicalLocation) return redirectResponse(url, canonicalLocation);
  return redirectResponse(url, lowercasePath);
}

export async function routeStagingRequest(request, assets) {
  const url = new URL(request.url);

  if (url.hostname === "exmarkets.co.za" || url.hostname === "www.exmarkets.co.za") {
    return redirectResponse(
      url,
      "https://economiclab.co.za" + url.pathname + url.search,
      301,
    );
  }

  const caseVariantRedirect = await redirectCaseVariant(request, assets);
  if (caseVariantRedirect) return caseVariantRedirect;

  const redirect = findRedirect(url.pathname);
  if (redirect) return redirectResponse(url, redirect);

  const rewrite = rewrites.get(url.pathname);
  if (rewrite) return fetchAsset(rewriteRequest(request, rewrite), assets);

  const staticResponse = await fetchStaticAsset(request, assets);
  if (staticResponse.status !== 404) return staticResponse;

  if (url.pathname.startsWith("/markets/")) {
    return fetchAsset(rewriteRequest(request, "/instrument.html"), assets);
  }

  return staticResponse;
}
