# Public Website Authentication

This guide covers the public website at `https://economiclab.co.za` and its
independent Supabase project:

- Project: `economiclab-public-data`
- Project reference: `lueqgwbqvkjgxotdtlir`

It does not configure or use `app.economiclab.co.za`.

## Current state

- The public site's Supabase Auth integration uses email/password sign-up and
  sign-in, email verification, and password recovery.
- The project owner reports that Auth email delivery is configured through the
  existing Resend SMTP integration. SMTP credentials and other private values
  belong only in the Supabase dashboard; do not copy them into this repository,
  browser assets, logs, or this guide. The configuration was not independently
  inspected in this read-only repository review.
- The `public.member_profiles` migration
  (`supabase/migrations/20261209000001_public_member_profiles.sql`) was
  already applied successfully to this public project, according to the project
  owner. Do not rerun or replace it.
- The separate `service_role` cleanup was also executed and verified by the
  project owner. It revoked `REFERENCES`, `TRIGGER`, and `TRUNCATE` on
  `public.member_profiles`; the reported effective checks for all seven table
  privileges were false. This cleanup is separate from the migration and is
  not encoded by that migration.
- Browser authentication is configured in
  `assets/js/public-auth-config.js` with the public project URL and a
  publishable key. Publishable keys are intended for browser use and are not
  service-role or secret keys. The browser must never receive a service-role
  key, secret key, SMTP credential, or other private credential.
- `registrationEnabled` remains deliberately `false`. The registration page
  and client also keep registration unavailable. Do not enable registration in
  the browser config or Supabase Auth settings without explicit approval.

The local migration matches the complete SQL recorded in the pre-execution
repository review. No Supabase SQL Editor execution transcript or database-side
content digest is available, so the exact bytes submitted during execution
cannot be independently confirmed from those records.

## Netlify routes and redirects

The repository's `netlify.toml` publishes the repository root (`publish = "."`).
The authentication routes are static directory pages:

- `/login/` → `login/index.html`
- `/register/` → `register/index.html`
- `/forgot-password/` → `forgot-password/index.html`
- `/auth/callback/` → `auth/callback/index.html`
- `/account/` → `account/index.html`

No authentication-specific Netlify rewrite is required for these static
routes. Do not add a catch-all rewrite that prevents the directory index files
from being served. The existing legacy-host redirect in `netlify.toml` is
conditional on the `exmarkets.co.za` host; it is not an authentication route.
The authentication files and their shared assets must be present in the
production Netlify deploy for the routes to work.

The browser builds the sign-up callback as
`/auth/callback/` on the current origin. Password recovery uses
`/auth/callback/?flow=recovery`. In the **public** Supabase project's Auth
URL configuration, verify that the Site URL is
`https://economiclab.co.za` and that the redirect allowlist permits the
callback URLs actually used:

- `https://economiclab.co.za/auth/callback/`
- `https://economiclab.co.za/auth/callback/?flow=recovery`
- The equivalent `https://www.economiclab.co.za/` URLs only if the `www` origin
  is intentionally used for authentication.
- A local callback URL only for the actual local development origin in use.

The dashboard allowlist and email-template links still require manual
verification. Confirm path and query-string matching, and verify that
production callback links stay on the public website rather than redirecting
to the separate application. No Netlify or Supabase settings were changed for
this guide.

## Profile and consent behavior

The applied migration creates `public.member_profiles`, its username index,
Auth and timestamp triggers, owner-only authenticated SELECT access, and the
profile RPCs. Existing Auth users are backfilled as pending profiles without
invented usernames or Terms history. New email/password registrations require
validated metadata and the current Terms version. Profile completion and
completed-profile edits use their respective RPCs; the edit RPC does not
change Terms history or onboarding status.
The current Terms version is `public-terms-v1`; its archived text is preserved
at `docs/legal-archive/terms-of-use-public-terms-v1.html`.

The standalone `service_role` cleanup must not be confused with the migration.
The owner reported that the cleanup was applied and verified on the existing
project; do not rerun or expand it as part of this guide.

## Remaining checks before live authentication testing

Registration remains disabled while these checks are pending:

1. Manually verify the public project's Auth URL allowlist, Site URL, email
   confirmation behavior, recovery template, and existing Resend sender
   configuration. Do not expose SMTP credentials.
2. Verify the production Netlify deploy contains all five static routes and
   their auth assets; confirm the callback route and recovery query work on the
   deployed public origin.
3. Complete an approved end-to-end test of email delivery, verification,
   confirmed and unconfirmed login handling, password recovery, callback
   handling, profile onboarding, profile editing, and sign-out. Use only an
   approved test account. Registration-flow testing requires separate explicit
   approval to enable registration; it remains disabled otherwise.
4. Before enabling registration, approve and document account retention and
   deletion handling, and establish a monitored support channel. The current
   Contact form is demonstrational.
5. Complete the public site's CSP/security-header and XSS review. The browser
   client persists its Auth session in browser storage, which is accessible to
   scripts running on the site.

The Supabase JavaScript client is pinned to `@supabase/supabase-js@2.57.4` and
loaded from its versioned ESM CDN URL. Keep the dependency pinned if its
delivery method changes.
