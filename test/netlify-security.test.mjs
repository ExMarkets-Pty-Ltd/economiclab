import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const repositoryRoot = path.resolve(".");
const netlifyConfig = readFileSync(path.join(repositoryRoot, "netlify.toml"), "utf8");

function readRedirectRules() {
  return netlifyConfig
    .split(/^[ \t]*\[\[redirects\]\][ \t]*$/m)
    .slice(1)
    .map((segment) => {
      const block = segment.split(/^[ \t]*\[[^\]]+\][ \t]*$/m, 1)[0];
      const value = (name) =>
        block.match(new RegExp(`^\\s*${name}\\s*=\\s*"([^"]+)"`, "m"))?.[1];
      const number = (name) => {
        const match = block.match(new RegExp(`^\\s*${name}\\s*=\\s*(\\d+)`, "m"));
        return match ? Number(match[1]) : undefined;
      };

      return {
        from: value("from"),
        to: value("to"),
        status: number("status"),
        force: /^\s*force\s*=\s*true\b/m.test(block),
        conditions: block.match(/^\s*conditions\s*=/m)?.[0],
        block,
      };
    });
}

const redirectRules = readRedirectRules();

function matchesPathPattern(pattern, pathname) {
  if (pattern.endsWith("*")) {
    return pathname.startsWith(pattern.slice(0, -1));
  }
  return pathname === pattern;
}

function findDenyRule(pathname) {
  return redirectRules.find(
    (rule) =>
      rule.status === 404 &&
      rule.force &&
      matchesPathPattern(rule.from, pathname),
  );
}

function findUnconditionalRedirect(pathname) {
  return redirectRules.find(
    (rule) =>
      !rule.conditions &&
      matchesPathPattern(rule.from, pathname),
  );
}

test("internal directories are force-denied before public route rewrites", () => {
  assert.equal(
    existsSync(path.join(repositoryRoot, "_redirects")),
    false,
    "a publish-directory _redirects file would run before netlify.toml rules",
  );

  const internalDirectories = [
    "/.git",
    "/.vscode",
    "/.venv",
    "/.wrangler",
    "/.cloudflare-staging",
    "/node_modules",
    "/api",
    "/content",
    "/docs",
    "/netlify",
    "/scripts",
    "/supabase",
    "/test",
    "/worker",
  ];

  for (const directory of internalDirectories) {
    for (const pathname of [directory, `${directory}/internal-file`]) {
      const rule = findDenyRule(pathname);
      assert.ok(rule, `${pathname} must have a forced deny rule`);
      assert.equal(rule.to, "/404.html", pathname);
    }
  }

  const legacyHostRedirect = redirectRules[0];
  const firstPublicRedirectIndex = redirectRules.findIndex(
    (rule) => rule.from === "/calendar",
  );
  const denyRuleIndexes = redirectRules.flatMap((rule, index) =>
    rule.status === 404 && rule.force ? [index] : [],
  );

  assert.equal(legacyHostRedirect.from, "/*");
  assert.match(legacyHostRedirect.block, /Host\s*=\s*\["exmarkets\.co\.za",\s*"www\.exmarkets\.co\.za"\]/);
  assert.ok(denyRuleIndexes.every((index) => index > 0));
  assert.ok(denyRuleIndexes.every((index) => index < firstPublicRedirectIndex));
});

test("internal documentation, SQL, development files, and source files are denied", () => {
  const internalFiles = [
    "/docs/PUBLIC-AUTH-SETUP.md",
    "/docs/SUPABASE-PRE-MIGRATION-VERIFICATION.sql",
    "/supabase/migrations/20261209000001_public_member_profiles.sql",
    "/supabase/tests/economic_calendar.sql",
    "/scripts/build-cloudflare-assets.mjs",
    "/test/public-auth.test.mjs",
    "/netlify/functions/market-data.js",
    "/worker/functions/market-data.mjs",
    "/api/market-data.js",
    "/README.md",
    "/assets/css/README.md",
    "/assets/js/README.md",
    "/package.json",
    "/package-lock.json",
    "/netlify.toml",
    "/wrangler.jsonc",
    "/tmp-gdp-server.js",
    "/temp_desktop_footer_redesign.py",
    "/articles/article-template.html",
    "/.env",
    "/.env.production",
  ];

  for (const pathname of internalFiles) {
    assert.ok(findDenyRule(pathname), `${pathname} must have a forced deny rule`);
  }
});

test("root design and reference images have explicit forced deny rules", () => {
  const imagePaths = [
    "/header-desktop.png",
    "/header-hero-desktop.png",
    "/header-hero-final.png",
    "/header-match-final.png",
    "/header-match-full-page.png",
    "/header-pixel-fit.png",
    "/mobile-header-check.png",
    "/mobile-header-final-tight-pass.png",
    "/mobile-header-menu-match.png",
    "/mobile-header-reference-tuned.png",
    "/mobile-menu-current.png",
    "/mobile-menu-final-pixel-pass.png",
    "/mobile-menu-reference-exact.png",
    "/mobile-menu-reference-match.png",
    "/mobile-menu-superfine-final.png",
  ];

  for (const pathname of imagePaths) {
    assert.ok(
      existsSync(path.join(repositoryRoot, pathname.slice(1))),
      `${pathname} image must remain in the repository`,
    );
    const rule = redirectRules.find((candidate) => candidate.from === pathname);
    assert.ok(rule, `${pathname} must have an exact deny rule`);
    assert.equal(rule.status, 404, pathname);
    assert.equal(rule.to, "/404.html", pathname);
    assert.equal(rule.force, true, pathname);
  }
});

test("all public authentication routes remain static and are not denied", () => {
  const routes = new Map([
    ["/login/", "login/index.html"],
    ["/register/", "register/index.html"],
    ["/forgot-password/", "forgot-password/index.html"],
    ["/auth/callback/", "auth/callback/index.html"],
    ["/account/", "account/index.html"],
  ]);

  for (const [route, file] of routes) {
    assert.ok(existsSync(path.join(repositoryRoot, file)), `${route} static page must exist`);
    assert.equal(findDenyRule(route), undefined, `${route} must not be denied`);
    assert.equal(findUnconditionalRedirect(route), undefined, `${route} must resolve to its static page`);
  }

  assert.match(
    readFileSync(path.join(repositoryRoot, "register/index.html"), "utf8"),
    /data-registration-fields disabled/,
  );
});

test("public assets and market pages remain accessible and existing redirects are preserved", () => {
  const publicFiles = [
    ["/assets/css/style.css", "assets/css/style.css"],
    ["/assets/css/public-auth.css", "assets/css/public-auth.css"],
    ["/assets/js/main.js", "assets/js/main.js"],
    ["/assets/js/public-auth-config.js", "assets/js/public-auth-config.js"],
    ["/assets/js/public-auth.js", "assets/js/public-auth.js"],
    ["/assets/js/public-auth-pages.js", "assets/js/public-auth-pages.js"],
    ["/assets/images/BlackBull Black Icon.png", "assets/images/BlackBull Black Icon.png"],
    ["/assets/images/BlackBull Black Logo.png", "assets/images/BlackBull Black Logo.png"],
    ["/assets/images/BlackBull White Icon.png", "assets/images/BlackBull White Icon.png"],
    ["/assets/images/BlackBull White logo.png", "assets/images/BlackBull White logo.png"],
    ["/assets/images/ExMarkets Black Transparent Logo.png", "assets/images/ExMarkets Black Transparent Logo.png"],
    ["/assets/images/ExMarkets Premium Transparent Black logo.png", "assets/images/ExMarkets Premium Transparent Black logo.png"],
    ["/assets/images/ExMarkets White Transparent logo.png", "assets/images/ExMarkets White Transparent logo.png"],
    ["/assets/images/FP Markets Black Icon.png", "assets/images/FP Markets Black Icon.png"],
    ["/assets/images/FP Markets White Icon.png", "assets/images/FP Markets White Icon.png"],
    ["/assets/images/fpmarkets black logo.png", "assets/images/fpmarkets black logo.png"],
    ["/assets/images/fpmarkets white logo.png", "assets/images/fpmarkets white logo.png"],
    ["/assets/images/HF Markets Black Icon.png", "assets/images/HF Markets Black Icon.png"],
    ["/assets/images/HF Markets White Icon.png", "assets/images/HF Markets White Icon.png"],
    ["/assets/images/hfmarkets black logo.png", "assets/images/hfmarkets black logo.png"],
    ["/assets/images/hfmarkets white logo.png", "assets/images/hfmarkets white logo.png"],
    ["/assets/images/xm black logo.png", "assets/images/xm black logo.png"],
    ["/assets/images/XM Icon.png", "assets/images/XM Icon.png"],
    ["/assets/images/xm white logo.png", "assets/images/xm white logo.png"],
    ["/markets.html", "markets.html"],
    ["/markets/forex/index.html", "markets/forex/index.html"],
    ["/data/calendars/economics/index.html", "data/calendars/economics/index.html"],
  ];

  for (const [route, file] of publicFiles) {
    assert.ok(existsSync(path.join(repositoryRoot, file)), `${route} public file must exist`);
    assert.equal(findDenyRule(route), undefined, `${route} must not be denied`);
    const redirect = findUnconditionalRedirect(route);
    assert.ok(!redirect || !redirect.force, `${route} static content must not be force-shadowed`);
  }

  const expectedRedirects = [
    ["/calendar", "/data/calendars/economics/index.html", 200],
    ["/broker-comparison/", "/brokers/broker-comparison/", 301],
    ["/articles/article-template", "/analysis", 301],
    ["/markets", "/markets.html", 200],
    ["/resources/*", "/data/:splat", 301],
    ["/trading/*", "/markets/:splat", 301],
    ["/about/terms-of-use/", "/about/terms-of-use/index.html", 200],
    ["/markets/risk-management", "/markets/overview/#risk-management", 301],
    ["/markets/*", "/instrument.html", 200],
  ];

  for (const [from, to, status] of expectedRedirects) {
    assert.ok(
      redirectRules.some(
        (rule) => rule.from === from && rule.to === to && rule.status === status,
      ),
      `existing redirect ${from} -> ${to} must remain`,
    );
  }
});
