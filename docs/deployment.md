# Cloudflare deployment preparation

## Current rollout boundary

This repository is a **local validation release**. Nothing here authorizes
deploying to production, applying remote migrations, enabling email delivery, or
publishing community financial data. Deployment requires explicit authorization
from the organization that owns the Cloudflare account, and every step below is
a reference for that approved operation rather than an instruction to run now.

`wrangler.toml` contains a configured D1 database identifier and R2 bucket.
Do not assume that omitting `account_id` or `[[routes]]` prevents remote changes:
Wrangler can resolve the account from its credentials. Local checks must use
`--local`; remote commands require an approved deployment.

## Application shape

One SvelteKit app (`@sveltejs/kit` 2.x, `@sveltejs/adapter-cloudflare` 7.x)
builds to a single Worker:

- `npm run build` writes `.svelte-kit/cloudflare/worker/index.js` plus assets.
- `wrangler.toml` binds `DB` (D1), `DOCUMENTS` (private R2) and `ASSETS`.
- `migrations_dir = "migrations"` keeps the existing SQL history; schema and
  migration files are unchanged by the rewrite.
- `nodejs_compat` is required by the adapter's server runtime.

There is no Rust toolchain, Wasm target, `worker-build`, static-site split, or
separate frontend build. `npm ci && npm run build` is the whole build.

## Cloudflare Builds commands

This project uses Cloudflare Workers Builds directly. Configure the production
branch's commands in the Worker's **Settings → Build**:

- Build command: `npm ci && npm run check && npm run test:unit && npm run build`
- Deploy command: `npm run deploy`

The deploy script (`npm run deploy`) builds, runs
`scripts/check-worker-build.mjs` (fails unless the built worker exports both
`fetch` and `scheduled` and the build carries the cron trigger and required
vars), then runs `wrangler d1 migrations apply DB --remote` before
`wrangler deploy`. Wrangler records applied migrations and skips them on later
builds; `&&` prevents deploying the Worker if a migration fails. Do not use bare
`npx wrangler deploy`, which does not apply D1 migrations. Never run this
production deploy command for preview branches; they need separate resources.

The Cloudflare Builds API token needs permission to deploy this Worker and its
assets and write to the configured D1 database. Store credentials
in Cloudflare's build configuration, not this repository. The dashboard command
and token permissions have not been verified here.

Keep schema changes backward-compatible: the currently deployed Worker continues
serving requests while migrations run, and a failed Worker deployment does not
undo a successful migration. Do not seed remote databases with local fixtures.

For an approved initial rollout, update the deploy command and retry the build
for the intended production commit. The dry-run check is:

```sh
printf 'n\n' | CI=1 npx wrangler deploy --dry-run --outdir /tmp/pt-dry
```

A dry run proves bundling and binding resolution only. It does not prove remote
bindings, quotas, Google login, secrets, or delivery readiness.

## Configuration: where each value lives

**All non-secret configuration lives in `wrangler.toml` `[vars]`** (and the
cron in `[triggers]`), so Git is the source of truth and a dashboard edit cannot
silently drift or go missing:

| Variable | Value | Purpose |
| --- | --- | --- |
| `APP_ORIGIN` | public origin, no trailing slash (`https://pocket.awscommunity.id`) | links in scheduled digest emails |
| `EMAIL_DELIVERY_ENABLED` | `"true"` or `"false"` | gates all SMTP delivery |
| `TURNSTILE_SITE_KEY` | the public site key of the Cloudflare Turnstile widget for the app's hostname | the bot check on the reimbursement claim form (`/reimburse/baru`, revise) |

**The Cloudflare dashboard (Settings → Variables and Secrets, or
`wrangler secret put NAME`) is only for secrets**, never committed:

- `SECRET_SESSION_KEY` (32+ characters), `GOOGLE_CLIENT_ID`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`
  (required while `EMAIL_DELIVERY_ENABLED="true"`)
- `TURNSTILE_SECRET_KEY`: the secret of that same Turnstile widget
- optional AI/MCP access: `MCP_READ_CREDENTIALS`, `MCP_OAUTH_CLIENTS`

**Turnstile (reimbursement claims).** Create one widget in the Cloudflare
dashboard (Turnstile → Add widget, mode *Managed*, hostname = the `APP_ORIGIN`
host), put its site key in `wrangler.toml` `[vars]` as `TURNSTILE_SITE_KEY` and
its secret in the dashboard as `TURNSTILE_SECRET_KEY`. The form renders the
widget with action `claim_submit`; the server verifies every token with
siteverify (`src/lib/server/claims/turnstile.ts`) and refuses the submission if
verification fails. Without both keys, claim submission answers 503 ("can't be
submitted right now") rather than skipping the check; the rest of the app is
unaffected and the scheduled digest is not blocked. Cloudflare's test keys
(`1x00000000000000000000AA` / `1x0000000000000000000000000000000AA`) are what
local development and the e2e harness use (they are the fallback when
`LOCAL_DEV=true`); `env.ts` reports them as invalid on a deployed Worker. The
app sets no Content-Security-Policy on pages, so `challenges.cloudflare.com`
needs no allowance; if one is added later, allow it in `script-src` and
`frame-src` for `/reimburse/*`.

`keep_vars = true` stays on so dashboard-managed values are not wiped by a
deploy, but do not add plain-text variables there. `LOCAL_DEV` is for
`.dev.vars` only and must never be set on a deployed Worker.

`src/lib/server/env.ts` validates this contract (names only, never values) on
both the request and the scheduled paths. A missing or invalid value is logged
with `CONFIGURATION ERROR`, never crashes an ordinary page load, makes the
scheduled digest record a `skipped` run with the reason, and appears as a
"Configuration problem" banner in Settings → Notifications → Scheduled digest.
That block also shows the last cron run (time, status, counts, reason) and the
next scheduled run; runs are stored in `scheduled_runs` (migration
`0025_scheduled_runs.sql`, pruned after ~90 days).

Local development: copy `.dev.vars.example` to `.dev.vars`. It overrides the
`[vars]` values, notably `EMAIL_DELIVERY_ENABLED=false`, so no local run or test
contacts a mail server.

## Read-only preflight — before asking to create or deploy

1. Install Node.js 22+ and run `npm ci`.
2. `npm test` locally (type check, unit, and every e2e suite; see the README).
3. `npm run build` and the dry run above.
4. Confirm `git status` is clean and no `Jago*.pdf`, `.dev.vars`, `.env`,
   `.wrangler/` state, or `local-data/` content is staged.
5. Record the commit SHA under review.

## Deployment runbook — reference for approved operations

Only after the owning organization authorizes a specific deployment:

1. Verify the D1 database id and R2 bucket in `wrangler.toml` belong to the
   intended Cloudflare account and environment.
2. Provide secrets out of band (see *Configuration* above): `SECRET_SESSION_KEY`
   (32+ chars), `GOOGLE_CLIENT_ID`, `TURNSTILE_SECRET_KEY` and the SMTP secrets. Never commit them.
   Non-secret variables come from `wrangler.toml`.
3. Use the Cloudflare Builds commands above so pending migrations run before
   deployment. For an approved manual deployment, build first with
   `npm ci && npm run build`, then run `npm run deploy`.
4. Confirm the Worker's health endpoint and that the deployed assets/bindings
   match the reviewed commit. Verify the remote migration history in the build
   logs; do **not** run `db:seed:local` against remote data.
5. Enable Google OAuth authorized origins for the deployed hostname before
   relying on Google sign-in.
6. Invitation SMTP uses the Worker secrets `SMTP_HOST`, `SMTP_PORT`,
   `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM`, gated by
   `EMAIL_DELIVERY_ENABLED="true"` in `wrangler.toml` `[vars]`. Keep local
   delivery disabled (`.dev.vars`). Use port 465 (implicit TLS) or 587 (mandatory
   STARTTLS), not port 25 (blocked by Workers). The host must resolve to a
   reachable mail server, not a Cloudflare-proxied or private address.
   Set credentials as Worker secrets, never in committed files. See
   [Cloudflare TCP restrictions](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#considerations).
   After deployment, an operator can Resend an existing invitation to a
   consenting recipient and check its mail status. No live SMTP delivery was
   performed during local validation.
   Notification emails (assignment, mention, and the manual weekly digest)
   use the same SMTP variables and the same `EMAIL_DELIVERY_ENABLED=true`
   gate. Each queued `notification_outbox` row records `sent_at`, `attempts`
   (at most 3) and `last_error`; unsent rows are retried on the organization's
   next delivery. With delivery disabled, rows stay queued and unsent. Rows
   older than 7 days are never emailed. After applying `0022_email_log.sql`,
      `APP_ORIGIN` (public origin, no trailing slash) must be set under `[vars]`
      in `wrangler.toml`. Cron runs daily at 08:00 Asia/Jakarta (`0 1 * * *`
      UTC); weekly digest eligibility is unchanged. Every run, including a
      skipped or failed one, is recorded in `scheduled_runs` and shown in
      Settings → Notifications.

Rollback: redeploy the previous commit's build. D1 migrations are append-only
history; this repository does not ship a down-migration.

## First administrator

A fresh database has no users. The first platform administrator is created by
signing in with Google once (which upserts the user row) and then granting
`is_platform_admin` through an approved SQL statement executed by an operator.
There is no public bootstrap endpoint, by design. Acceptance then proceeds with
synthetic fixtures in a staging organization before real records are handled.

## What the checks do not establish

- No production deployment, remote migration, or real email has been performed
  from this repository.
- Google ID-token verification is implemented and unit-tested against synthetic
  JWKS material, but a live Google sign-in has not been exercised here.
- Scripted SMTP tests do not establish real mail-server connectivity, credential
  validity, or inbox delivery.
- Rendered checks used a system Chrome over synthetic fixtures; they are not a
  full accessibility audit.

## Primary sources

- SvelteKit adapter-cloudflare documentation: <https://svelte.dev/docs/kit/adapter-cloudflare>
- Cloudflare Workers Builds documentation: <https://developers.cloudflare.com/workers/ci-cd/builds/>
- Wrangler configuration reference: <https://developers.cloudflare.com/workers/wrangler/configuration/>
