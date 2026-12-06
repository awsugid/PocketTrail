# 0007: Non-secret config in wrangler.toml, secrets in dashboard, validated config, additive D1 migrations

## Status

Accepted

## Context

PocketTrail runs as a single SvelteKit app on Cloudflare Workers with D1 and R2, built and deployed through Cloudflare Workers Builds from the production branch (`docs/deployment.md`). Checking secrets into Git risks credential leaks, while keeping non-secret runtime values (such as `APP_ORIGIN` for scheduled digest email links) only in the dashboard caused configuration drift and a cron job that silently did nothing. Production deploys also apply remote D1 migrations automatically before replacing the Worker bundle.

## Decision

1. **Non-secret, environment-stable config lives in `wrangler.toml`**: D1/R2/asset bindings, the cron trigger (`[triggers]`), and the required plain-text `[vars]` `APP_ORIGIN` and `EMAIL_DELIVERY_ENABLED`. `keep_vars = true` stays on only so that dashboard-managed values are not wiped by a deploy; `wrangler.toml` defines every non-secret variable and is the source of truth. `LOCAL_DEV` and local overrides come from `.dev.vars` only and are never set on a deployed Worker.
2. **Secrets live only in the Cloudflare dashboard** (or `wrangler secret put`, and `.dev.vars` locally, never committed): `SECRET_SESSION_KEY` (32+ characters), `GOOGLE_CLIENT_ID`, the `SMTP_*` credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, required while `EMAIL_DELIVERY_ENABLED="true"`), and the optional `MCP_OAUTH_CLIENTS` / `MCP_READ_CREDENTIALS`. A missing or short session key fails closed (`src/lib/server/auth.ts`).
3. **The configuration contract is validated in one place**: `checkConfig()` / `reportConfig()` in `src/lib/server/env.ts` check required vars and secrets on both the request path (`src/hooks.server.ts`) and the scheduled path (`src/lib/server/scheduled.ts`), reporting names and problem categories only, never values. Problems are logged as `CONFIGURATION ERROR` and never break an ordinary page load. A missing or invalid required *variable* makes the daily digest record a `skipped` run with the reason instead of silently queuing nothing.
4. **Every cron invocation leaves a trace**: migration `migrations/0025_scheduled_runs.sql` adds the `scheduled_runs` table (job, timing, `ok`/`skipped`/`error` status, reason, counts; no secrets, recipients or message content), written by `recordScheduledRun()` (`src/lib/server/scheduled_runs.ts`) and pruned after about 90 days. Settings → Notifications shows the last run and any configuration problem (`src/lib/server/digest_status.ts`).
5. **The deploy command is the guard rail**: `npm run deploy` (`package.json`) runs `npm run build && node scripts/check-worker-build.mjs && wrangler d1 migrations apply DB --remote && wrangler deploy`. `scripts/check-worker-build.mjs` loads the built worker and fails unless it exports both `fetch` and `scheduled` handlers and the built wrangler config carries the cron trigger and the required `[vars]`, so a build that would never run the cron is rejected before any migration touches production. `&&` also prevents deploying the Worker when a migration fails.
6. **Migrations are strictly additive and backward-compatible**: because migrations apply while the previous Worker still serves traffic, and D1 has no automatic rollback if Worker deployment fails, every file in `migrations/` must be safe for the currently deployed Worker.

## Consequences

- Public runtime settings like `APP_ORIGIN` are version-controlled and code-reviewed alongside the code that reads them; `tests/env.test.ts` and `tests/scheduled_runs.test.ts` cover the contract and the run log.
- Credentials stay out of Git and cannot be wiped by deploys or leaked via `wrangler.toml`.
- A misconfigured or unbuildable deploy is visible (build failure, `CONFIGURATION ERROR` log, a `skipped` run in the app) instead of a silent cron no-op.
- Destructive schema changes (dropping/renaming columns or tightening constraints) must be rolled out across multiple deploys using expand-and-contract migrations rather than a single breaking migration.
- Operational detail lives in [deployment.md](../deployment.md); `AGENTS.md` links this record from its conventions.
- A view may be dropped and recreated in a single migration file when its columns and every existing branch stay as they were and the change only adds rows (`migrations/0029_claim_review_conflicts.sql`: one extra `UNION` branch that yields nothing until claims exist). Such a rebuild stays in its own file, with the reasoning in its header.
