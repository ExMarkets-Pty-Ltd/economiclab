import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveContainedSourcePath } from "../scripts/resolve-contained-source-path.mjs";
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

function createPathFixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), "economiclab-staging-paths-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const repositoryRoot = path.join(directory, "repository");
  mkdirSync(repositoryRoot);
  return { directory, repositoryRoot };
}

function createSymlinkOrSkip(t, target, linkPath, type) {
  try {
    symlinkSync(target, linkPath, type);
    return true;
  } catch (error) {
    if (!["EACCES", "EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) {
      throw error;
    }
    t.skip(`The test environment does not permit symlink creation (${error.code}).`);
    return false;
  }
}

test("the staging build publishes public pages and excludes repository files", () => {
  assert.ok(existsSync(path.join(publicRoot, "index.html")));
  assert.ok(existsSync(path.join(publicRoot, "data/calendars/economics/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "assets/components/footer.html")));
  assert.ok(existsSync(path.join(publicRoot, "assets/css/style.css")));
  assert.ok(existsSync(path.join(publicRoot, "assets/js/main.js")));
  assert.ok(existsSync(path.join(publicRoot, "assets/css/public-auth.css")));
  assert.ok(existsSync(path.join(publicRoot, "assets/js/public-auth-config.js")));
  assert.ok(existsSync(path.join(publicRoot, "assets/js/public-auth.js")));
  assert.ok(existsSync(path.join(publicRoot, "assets/js/public-auth-pages.js")));
  assert.ok(existsSync(path.join(publicRoot, "register/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "login/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "forgot-password/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "auth/callback/index.html")));
  assert.ok(existsSync(path.join(publicRoot, "account/index.html")));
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
  assert.equal(
    readFileSync(path.join(publicRoot, "assets/css/style.css"), "utf8"),
    readFileSync(path.resolve("assets/css/style.css"), "utf8"),
  );
});

test("the source path validator rejects a file symlink outside the repository", (t) => {
  const { directory, repositoryRoot } = createPathFixture(t);
  const publicDirectory = path.join(repositoryRoot, "assets", "js");
  const outsideFile = path.join(directory, "outside.js");
  const symlinkPath = path.join(publicDirectory, "linked.js");
  mkdirSync(publicDirectory, { recursive: true });
  writeFileSync(outsideFile, "outside repository");

  if (!createSymlinkOrSkip(t, outsideFile, symlinkPath, "file")) return;

  assert.throws(
    () => resolveContainedSourcePath(repositoryRoot, "assets/js/linked.js"),
    /symbolic link/i,
  );
});

test("the source path validator rejects a nested directory symlink outside the repository", (t) => {
  const { directory, repositoryRoot } = createPathFixture(t);
  const publicDirectory = path.join(repositoryRoot, "assets");
  const outsideDirectory = path.join(directory, "outside");
  const symlinkPath = path.join(publicDirectory, "linked");
  mkdirSync(publicDirectory, { recursive: true });
  mkdirSync(outsideDirectory);
  writeFileSync(path.join(outsideDirectory, "outside.js"), "outside repository");

  const symlinkType = process.platform === "win32" ? "junction" : "dir";
  if (!createSymlinkOrSkip(t, outsideDirectory, symlinkPath, symlinkType)) return;

  assert.throws(
    () => resolveContainedSourcePath(repositoryRoot, "assets/linked/outside.js"),
    /symbolic link/i,
  );
});

test("the source path validator allows normal in-repository public files", (t) => {
  const { repositoryRoot } = createPathFixture(t);
  const sourcePath = path.join(repositoryRoot, "assets", "css", "style.css");
  mkdirSync(path.dirname(sourcePath), { recursive: true });
  writeFileSync(sourcePath, "public stylesheet");

  const resolvedPath = resolveContainedSourcePath(repositoryRoot, "assets/css/style.css");
  assert.equal(resolvedPath, sourcePath);
  assert.equal(readFileSync(resolvedPath, "utf8"), "public stylesheet");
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

test("public authentication routes resolve to their static page files", async () => {
  const paths = [
    "/register/index.html",
    "/login/index.html",
    "/forgot-password/index.html",
    "/auth/callback/index.html",
    "/account/index.html",
  ];
  const assets = createAssets(new Set(paths));

  for (const route of ["/register/", "/login/", "/forgot-password/", "/auth/callback/?flow=recovery", "/account/"]) {
    const response = await routeStagingRequest(new Request(`https://staging.example${route}`), assets);
    assert.equal(response.status, 200, route);
    assert.match(await response.text(), /asset:/, route);
  }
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
