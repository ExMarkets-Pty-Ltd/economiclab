# Cloudflare Workers staging

The Cloudflare preview is a separate Worker named `economiclab-public-staging`.
It serves a generated, allowlisted copy of tracked website files from
`.cloudflare-staging/public`. It does not publish the repository root, and it
does not deploy Netlify Functions or connect to a custom domain.

## Requirements

- Node.js and npm
- Wrangler 4.171.0 (the npm scripts use this pinned version through `npx`)
- A Cloudflare account with a `workers.dev` subdomain enabled
- Cloudflare CLI authentication for deployment

## Local development

```powershell
npm run cf:assets
npm run cf:dev
```

`cf:dev` rebuilds the allowlisted public asset directory before starting
Wrangler. The local server uses the same Worker routing as the Cloudflare
preview.

## Deploy the staging preview

For an existing, authenticated Cloudflare account:

```powershell
npx --yes wrangler@4.171.0 login
npm run cf:deploy:staging
```

For an unauthenticated, claimable temporary preview account:

```powershell
npm run cf:deploy:staging:temporary
```

The temporary flow requires accepting Cloudflare's Terms of Service and Privacy
Policy. It prints a public preview URL and a claim URL; claim the account within
the time Cloudflare specifies if the deployment must persist.

Wrangler prints the preview URL in the form
`https://economiclab-public-staging.<account-subdomain>.workers.dev`. This
configuration enables only the Worker and its `workers.dev` preview URLs; it
does not configure `economiclab.co.za`, change DNS, or remove Netlify.

## Static asset allowlist

The asset builder copies tracked HTML pages while excluding repository and
development directories. It includes public JavaScript and CSS from the site
asset, data, and resources trees; media under `assets/`; and the root favicon,
robots file, and sitemap. It excludes dependencies, Netlify/API/Worker source,
tests, docs, environment files, package metadata, archives, and local screenshots.
The builder creates a generated Worker module mapping lowercase URL paths to
the original-case public asset paths, matching Netlify's case-normalized URLs
without duplicating or renaming source files. The output directory is ignored
by Git and has a generated `.assetsignore` as a second exclusion layer.

To rebuild after changing a public asset, ensure it is tracked and run
`npm run cf:assets`. The builder refuses to clear an existing output directory
unless its staging marker is present.

## Routing scope

The Worker translates the current Netlify redirects and rewrites while keeping
the requested URL for 200 rewrites. Existing static market-category pages take
precedence over the `/markets/*` instrument-template fallback. Query strings
are retained on redirects.

Stage 2 deployed the static site without Netlify Functions. Stage 3 adds
Cloudflare handlers for the six existing `/.netlify/functions/...` endpoints;
see [CLOUDFLARE-STAGE3.md](./CLOUDFLARE-STAGE3.md) for their compatibility and
configuration details.

## Remove the preview

After confirming that the staging preview is no longer needed, remove only the
`economiclab-public-staging` Worker in the Cloudflare dashboard or run
`npx --yes wrangler@4.171.0 delete --name economiclab-public-staging`.
This does not affect the Netlify site or production DNS.
