# 0007: Non-secret config in wrangler.toml, secrets in dashboard, additive D1 migrations

## Status

Accepted

## Context

PocketTrail runs as a single SvelteKit app on Cloudflare Workers with D1 and R2, built and deployed via Cloudflare Workers Builds on pushes to `main` (`docs/deployment.md`). Checking secrets into Git risks credential leaks, while keeping non-secret runtime values (such as `APP_ORIGIN` for scheduled digest email links) only in the dashboard caused configuration drift and skipped cron deliveries (`src/lib/server/scheduled.ts`). In addition, production deploys apply remote D1 migrations automatically before replacing the Worker bundle.

## Decision

1. **Non-secret, environment-stable config lives in `wrangler.toml`**: D1/R2/asset bindings, cron triggers (`[triggers]`), and public plain-text `[vars]` such as `APP_ORIGIN`. `keep_vars = true` preserves dashboard-managed operational toggles (such as `EMAIL_DELIVERY_ENABLED` and SMTP host/port) across deployments.
2. **Secrets live only in the Cloudflare dashboard** (and `.dev.vars` locally, never committed): `SECRET_SESSION_KEY`, `GOOGLE_CLIENT_ID`, SMTP credentials, and `MCP_OAUTH_CLIENTS`. Missing signing keys fail closed (`src/lib/server/auth.ts`).
3. **Migrations are strictly additive and backward-compatible**: `npm run deploy` (`package.json`) runs `wrangler d1 migrations apply DB --remote && wrangler deploy`. Because migrations apply while the previous Worker still serves traffic—and D1 has no automatic rollback if Worker deployment fails—every file in `migrations/` must be additive and safe for the currently deployed Worker.

## Consequences

- Public runtime settings like `APP_ORIGIN` are version-controlled and code-reviewed alongside the code that reads them.
- Credentials stay out of Git and cannot accidentally be wiped by deploys or leaked via `wrangler.toml`.
- Destructive schema changes (dropping/renaming columns or tightening constraints) must be rolled out across multiple deploys using expand-and-contract migrations rather than a single breaking migration.
