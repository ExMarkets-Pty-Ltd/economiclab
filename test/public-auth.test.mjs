import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = path.resolve(".");
const clientSource = readFileSync(path.join(root, "assets/js/public-auth.js"), "utf8");

function loadAuth(config) {
  const window = { ECONOMICLAB_PUBLIC_AUTH_CONFIG: config };
  vm.runInNewContext(clientSource, { window, Promise });
  return window.EconomicLabPublicAuth;
}

test("public auth client refuses to initialize with the documented placeholder key", async () => {
  const auth = loadAuth({
    supabaseUrl: "https://lueqgwbqvkjgxotdtlir.supabase.co",
    publishableKey: "REPLACE_WITH_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  });
  await assert.rejects(auth.getClient(), /not configured/);
});

test("public auth client rejects a different Supabase project URL", async () => {
  const auth = loadAuth({
    supabaseUrl: "https://another-project.supabase.co",
    publishableKey: "public-test-key",
  });
  await assert.rejects(auth.getClient(), /not configured/);
});

test("auth errors do not reveal whether an email account exists", () => {
  const auth = loadAuth({});
  const generic = "Email or password is incorrect.";
  assert.equal(auth.safeAuthMessage({ message: "Invalid login credentials" }, "fallback"), generic);
  assert.equal(auth.safeAuthMessage({ message: "Email not confirmed" }, "fallback"), generic);
  assert.equal(auth.safeAuthMessage({ message: "other backend detail" }, generic), generic);
});

test("member profile migration uses owner-only RLS and public-project isolation", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");
  const header = readFileSync(path.join(root, "assets/js/main.js"), "utf8");
  const setup = readFileSync(path.join(root, "docs/PUBLIC-AUTH-SETUP.md"), "utf8");

  assert.match(migration, /alter table public\.member_profiles enable row level security/);
  assert.match(migration, /revoke all on table public\.member_profiles from public, anon, authenticated/);
  assert.match(migration, /grant select on table public\.member_profiles to authenticated/);
  assert.doesNotMatch(migration, /grant update\b/i);
  assert.doesNotMatch(migration, /create policy\s+"[^"]*update[^"]*"|for update\s+to authenticated/i);
  assert.match(migration, /using \(id = \(select auth\.uid\(\)\)\)/);
  assert.doesNotMatch(migration, /service_role|PUBLIC_CALENDAR_DATABASE_SERVICE_ROLE_KEY/);

  assert.match(header, /href="\/login\/"/);
  assert.match(header, /href="\/register\/"/);
  assert.match(header, /href="\/account\/"/);
  assert.doesNotMatch(header, /app\.economiclab\.co\.za/);
  assert.match(setup, /lueqgwbqvkjgxotdtlir/);
});

test("profile migration supports strict email signup and pending future Auth identities", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");
  const browserSource = readFileSync(path.join(root, "assets/js/public-auth-pages.js"), "utf8");

  assert.match(migration, /economiclab_registration[^\n]*= 'true'/);
  assert.match(migration, /terms_accepted.*is distinct from 'true'/);
  assert.match(migration, /onboarding_completed boolean not null default false/);
  assert.match(migration, /not onboarding_completed/);
  assert.match(migration, /avatar_url ~ '\^https:\/\/'/);
  assert.match(migration, /create function public\.complete_member_profile/);
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /p_terms_accepted is distinct from true/);
  assert.match(migration, /p_terms_version is distinct from 'public-terms-v1'/);

  assert.match(browserSource, /economiclab_registration: true/);
  assert.match(browserSource, /terms_accepted: true/);
  assert.match(browserSource, /terms_version: termsVersion/);
  assert.match(browserSource, /economiclab_registration: true/);
  assert.match(browserSource, /onboarding_completed/);
  assert.match(browserSource, /complete_member_profile/);
  assert.match(browserSource, /Avatar URL must use HTTPS/);
});

test("non-registration identities receive null usernames and cannot collide", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");
  const pendingMatch = migration.match(/else\s+insert into public\.member_profiles \([\s\S]*?end if;/);
  const pendingBlock = pendingMatch?.[0] || "";

  assert.ok(pendingMatch, "pending-profile branch must exist");
  assert.match(pendingBlock, /new\.id,\s+null,/);
  assert.doesNotMatch(pendingBlock, /v_username/);
  assert.doesNotMatch(pendingBlock, /terms_accepted_at,\s+pg_catalog\.now/);
  assert.match(migration, /create unique index member_profiles_username_lower_unique/);
});

test("Terms timestamps preserve same-version acceptance and refresh changed versions", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  assert.match(migration, /v_existing_terms_version is not distinct from p_terms_version/);
  assert.match(migration, /v_existing_terms_accepted_at is not null/);
  assert.match(migration, /v_new_terms_accepted_at := v_existing_terms_accepted_at/);
  assert.match(migration, /v_new_terms_accepted_at := pg_catalog\.now\(\)/);
  assert.match(migration, /terms_accepted_at = v_new_terms_accepted_at/);
});

test("direct table profile updates are revoked and browser edits use the secure RPC", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");
  const browserSource = readFileSync(path.join(root, "assets/js/public-auth-pages.js"), "utf8");
  const updateStart = migration.indexOf("create function public.update_member_profile(");
  const updateGrantStart = migration.indexOf("revoke all on function public.update_member_profile", updateStart);
  const updateBlock = migration.slice(updateStart, updateGrantStart);

  assert.doesNotMatch(migration, /grant update \(username, full_name, avatar_url\)/);
  assert.doesNotMatch(migration, /create policy "Members can update their own profile"/);
  assert.doesNotMatch(migration, /for update\s+to authenticated/s);
  assert.match(updateBlock, /v_user_id uuid := auth\.uid\(\)/);
  assert.match(updateBlock, /and onboarding_completed = true/);
  assert.doesNotMatch(updateBlock, /terms_accepted_at|terms_version/);
  assert.match(migration, /if new\.raw_user_meta_data ->> 'economiclab_registration' = 'true'/);
  assert.match(migration, /onboarding_completed,\s+true|onboarding_completed\s*\)\s*values[\s\S]*?true/s);
  assert.match(migration, /else\s+insert into public\.member_profiles[\s\S]*?null,\s+null,\s+false/s);
  assert.match(migration, /revoke all on function public\.update_member_profile/);
  assert.match(migration, /grant execute on function public\.update_member_profile.*to authenticated/s);
  assert.doesNotMatch(browserSource, /from\("member_profiles"\)\.update/);
  assert.match(browserSource, /client\.rpc\("update_member_profile"/);
});

test("update RPC is restricted to authenticated users and accepts no account ID", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  assert.match(migration, /create function public\.update_member_profile\([\s\S]*?p_full_name text,[\s\S]*?p_username text,[\s\S]*?p_avatar_url text/);
  assert.doesNotMatch(migration, /create function public\.update_member_profile\([\s\S]*?p_user_id|p_account_id/);
  assert.match(migration, /v_user_id uuid := auth\.uid\(\)/);
  assert.match(migration, /revoke all on function public\.update_member_profile\(text, text, text\)[\s\S]*?from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.update_member_profile\(text, text, text\)[\s\S]*?to authenticated/);
});

test("pending users require RPC onboarding and cannot bypass Terms", () => {
  const browserSource = readFileSync(path.join(root, "assets/js/public-auth-pages.js"), "utf8");
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  assert.match(browserSource, /passwordForm\.hidden = !profile\.onboarding_completed/);
  assert.match(browserSource, /!profile\.onboarding_completed/);
  assert.match(browserSource, /client\.rpc\("complete_member_profile"/);
  assert.match(browserSource, /p_terms_accepted: true/);
  assert.match(browserSource, /p_terms_version: "public-terms-v1"/);
  assert.match(migration, /onboarding_completed = true/);
  assert.match(migration, /grant execute on function public\.complete_member_profile.*to authenticated/s);
});

test("update RPC rejects invalid profile fields and duplicate usernames safely", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  assert.match(migration, /if v_username is null or v_username !~ '\^\[a-z0-9_\]\{3,32\}\$'/);
  assert.match(migration, /p_full_name is null or char_length\(btrim\(p_full_name\)\) not between 1 and 120/);
  assert.match(migration, /p_avatar_url !~ '\^https:\/\/'/);
  assert.match(migration, /where id = v_user_id\s+and onboarding_completed = true/);
  assert.match(migration, /create unique index member_profiles_username_lower_unique/);
});

test("profile migration preserves existing and rejects invalid onboarding scenarios", () => {
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  assert.match(migration, /insert into public\.member_profiles \(id, full_name\)/);
  assert.match(migration, /on conflict \(id\) do nothing/);
  assert.match(migration, /terms_accepted_at is not null/);
  assert.match(migration, /terms_version = 'public-terms-v1'/);
  assert.match(migration, /member_profiles_username_lower_unique/);
  assert.match(migration, /username !~ '\^\[a-z0-9_\]\{3,32\}\$'/);
  assert.match(migration, /grant execute on function public\.complete_member_profile.*to authenticated/s);
});

test("browser signup and migration use the same Terms version", () => {
  const browserSource = readFileSync(path.join(root, "assets/js/public-auth-pages.js"), "utf8");
  const migration = readFileSync(path.join(root, "supabase/migrations/20261209000001_public_member_profiles.sql"), "utf8");

  const browserMatch = browserSource.match(/const termsVersion = "([^"]+)";/);
  const migrationMatch = migration.match(/terms_version.*?is distinct from '([^']+)'/);

  assert.ok(browserMatch, "browser Terms version must be declared");
  assert.ok(migrationMatch, "migration canonical Terms version must be declared");
  assert.equal(browserMatch[1], migrationMatch[1]);
  assert.equal(browserMatch[1], "public-terms-v1");
  assert.doesNotMatch(browserSource, /2026-12-09/);
});

test("registration form is visibly and structurally disabled while registration is off", () => {
  const registerHtml = readFileSync(path.join(root, "register/index.html"), "utf8");
  const browserSource = readFileSync(path.join(root, "assets/js/public-auth-pages.js"), "utf8");
  const config = readFileSync(path.join(root, "assets/js/public-auth-config.js"), "utf8");

  assert.match(registerHtml, /<fieldset[^>]*data-registration-fields[^>]*disabled/);
  assert.match(registerHtml, /Public registration is temporarily unavailable/);
  assert.match(registerHtml, /<button class="public-auth-primary" type="submit"[^>]*>/);
  assert.match(browserSource, /Public registration is temporarily unavailable/);
  assert.match(browserSource, /fields\.disabled = true/);
  assert.match(config, /registrationEnabled:\s*false/);
});

test("public auth forms are marked noindex and point only to public routes", () => {
  for (const asset of [
    "assets/js/public-auth-config.js",
    "assets/js/public-auth.js",
    "assets/js/public-auth-pages.js",
    "assets/css/public-auth.css",
  ]) {
    assert.ok(readFileSync(path.join(root, asset), "utf8").length > 0, asset);
  }
  for (const page of ["register", "login", "forgot-password", "auth/callback", "account"]) {
    const html = readFileSync(path.join(root, page, "index.html"), "utf8");
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.match(html, /\/assets\/js\/public-auth\.js/);
    assert.doesNotMatch(html, /(?:href|src)=["']https?:\/\/app\.economiclab\.co\.za/i);
  }
});