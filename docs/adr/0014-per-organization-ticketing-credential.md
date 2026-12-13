# 0014: Per-organization ticketing credential

## Status

Accepted. Relates to [ADR 0007](0007-config-secrets-and-additive-migrations.md). Build spec: [docs/projects.md](../projects.md).

## Context

Syncing expected amounts needs a self-hosted Pretix base URL, an organizer slug and an API token. ADR 0007 keeps deployment secrets in the Cloudflare dashboard, but that fits values shared by the whole deployment. Different PocketTrail organizations map to different Pretix organizers (for example UG Jakarta and UG Indonesia), each with its own team and token. This is the first third-party credential that belongs to an organization.

## Decision

1. Each organization may store one ticketing connection (1:1): Pretix base URL, organizer slug and a read-only team API token.
2. The token is stored encrypted in D1, using the key material that ADR 0007 already keeps as a Worker secret. It is write-only: never returned to the browser, never exposed over MCP, never logged. The UI shows only that a token is set.
3. Only members with `ManageProjects` can set, replace or remove it, and doing so is audited. It is used only server-side, with `Authorization: Token <token>`, for read-only requests.
4. Changing the base URL or organizer slug requires entering a new token: a stored token is never re-sent to a different destination. Requests do not follow redirects, time out after 10 s and are bounded in pages and total time; sync refuses events whose currency is not IDR.
5. This amends ADR 0007: secrets are no longer only deployment-wide Worker secrets; per-organization credentials are the exception, encrypted at rest with a deployment secret.

## Alternatives considered

- **One deployment-wide Worker secret.** Cannot serve organizations that use different Pretix organizers and tokens, and would require a redeploy to change. Rejected.

## Consequences

- A database leak alone does not reveal tokens; the encryption key stays in the dashboard.
- A read-only token limits the damage of a leak to reading ticket data.
- Deleting an organization or its connection must delete the stored token.
- Tests must assert the token never appears in page data, MCP output or audit text.
