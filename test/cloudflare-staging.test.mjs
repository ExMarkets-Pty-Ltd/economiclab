import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { routeStagingRequest } from "../worker/routing.mjs";

const publicRoot = path.resolve(".cloudflare-staging/public");

function createAssets(files) {
  return {
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (!files.has(pathname)) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(`asset:${pathname}`, {
        headers: { "Content-Type": pathname.endsWith(".html") ? "text/html" : "text/plain" },
      });
    },
  };
}

test("the staging build publishes public pages and excludes repository files", () => {
  assert.ok(existsSync(path.join(publicRoot, "index.html")));
  assert.ok(existsSync(path.join(publicRoot, "data/calendars/economics/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "assets/components/footer.html")));
  assert.ok(existsSync(path.join(publicRoot, "assets/css/style.css")));
  assert.ok(existsSync(path.join(publicRoot, "assets/js/main.js")));
  assert.ok(existsSync(path.join(publicRoot, "robots.txt")));
  assert.ok(existsSync(path.join(publicRoot, "sitemap.xml")));

  for (const excluded of [
    "README.md",
    "package.json",
    "netlify.toml",
    "node_modules",
    "api",
    "netlify",
    "worker",
    ".git",
    ".env",
    "header-desktop.png",
  ]) {
    assert.equal(existsSync(path.join(publicRoot, excluded)), false, excluded);
  }

  assert.ok(readFileSync(path.join(publicRoot, ".assetsignore"), "utf8").includes("node_modules"));
  assert.ok(readdirSync(publicRoot).includes("index.html"));
});

test("the calendar alias rewrites to the existing calendar page and preserves query strings", async () => {
  const assets = createAssets(new Set(["/data/calendars/economics/index.html"]));
  const response = await routeStagingRequest(
    new Request("https://staging.example/calendar?source=preview"),
    assets,
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "asset:/data/calendars/economics/index.html");
});

test("legacy redirects preserve query strings and fragment destinations", async () => {
  const assets = createAssets(new Set());
  const response = await routeStagingRequest(
    new Request("https://staging.example/trading/risk-management?source=preview"),
    assets,
  );

  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get("Location"),
    "https://staging.example/markets/overview/?source=preview#risk-management",
  );
});

test("case-variant static URLs redirect to lowercase canonical paths", async () => {
  const assets = createAssets(new Set(["/data/biggest-market-movers/CPI/index.html"]));
  const redirect = await routeStagingRequest(
    new Request("https://staging.example/data/biggest-market-movers/CPI/?source=preview"),
    assets,
  );

  assert.equal(redirect.status, 301);
  assert.equal(
    redirect.headers.get("Location"),
    "https://staging.example/data/biggest-market-movers/cpi/?source=preview",
  );

  const canonical = await routeStagingRequest(
    new Request("https://staging.example/data/biggest-market-movers/cpi/"),
    assets,
  );
  assert.equal(canonical.status, 200);
  assert.equal(await canonical.text(), "asset:/data/biggest-market-movers/CPI/index.html");
});

test("the ExMarkets host redirect keeps path and query", async () => {
  const assets = createAssets(new Set());
  const response = await routeStagingRequest(
    new Request("https://www.exmarkets.co.za/old/path?ref=preview"),
    assets,
  );

  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get("Location"),
    "https://economiclab.co.za/old/path?ref=preview",
  );
});

test("static nested market pages win before the instrument fallback", async () => {
  const assets = createAssets(new Set(["/markets/forex/index.html", "/instrument.html"]));
  const response = await routeStagingRequest(
    new Request("https://staging.example/markets/forex/"),
    assets,
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "asset:/markets/forex/index.html");
});

test("unmatched instrument routes use the instrument template without changing the URL", async () => {
  const assets = createAssets(new Set(["/instrument.html"]));
  const response = await routeStagingRequest(
    new Request("https://staging.example/markets/eurusd"),
    assets,
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "asset:/instrument.html");
});

test("unmatched non-market routes remain 404", async () => {
  const response = await routeStagingRequest(
    new Request("https://staging.example/not-a-page"),
    createAssets(new Set()),
  );

  assert.equal(response.status, 404);
});

test("resource and trading wildcards preserve the remaining path and query", async () => {
  const assets = createAssets(new Set());
  const resourceResponse = await routeStagingRequest(
    new Request("https://staging.example/resources/calendars/earnings/?year=2026"),
    assets,
  );
  const tradingResponse = await routeStagingRequest(
    new Request("https://staging.example/trading/gold-commodities?view=all"),
    assets,
  );

  assert.equal(resourceResponse.status, 301);
  assert.equal(
    resourceResponse.headers.get("Location"),
    "https://staging.example/data/calendars/earnings/?year=2026",
  );
  assert.equal(tradingResponse.status, 301);
  assert.equal(
    tradingResponse.headers.get("Location"),
    "https://staging.example/markets/gold-commodities?view=all",
  );
});
