# 0005: Legacy org-bound MCP grants stay org-bound

## Status

Accepted

## Context

Before user-wide MCP connections were introduced ([0004](0004-user-wide-mcp-live-per-org-isolation.md)), users granted OAuth access to an AI client for one specific organization (`mcp_grants.org_id`). Silently upgrading those existing grants to cover all of a user's organizations would violate the principle of least privilege by widening access beyond what the user consented to.

## Decision

Migration `migrations/0024_mcp_all_orgs.sql` adds `all_orgs INTEGER NOT NULL DEFAULT 0` to `mcp_grants`. Pre-existing grants keep `all_orgs = 0` and remain permanently restricted to their original `org_id` across every enforcement point:

- Bearer token validation (`delegatedCredential()` in `src/lib/server/mcp_oauth.ts`) checks membership only in the bound organization when `all_orgs = 0`.
- Refresh-token rotation (`src/routes/oauth/token/+server.ts`) preserves the existing grant row and re-checks membership against `(g.all_orgs = 1 OR m.org_id = g.org_id)`.
- Organization coverage (`accessibleOrgs()` in `src/lib/server/mcp_orgs.ts`) filters to `tenant.org.slug === c.orgSlug` unless `c.allOrgs` is true.
- Delegated write guards (`src/lib/server/expense_reviews.ts`, `src/lib/server/txns/mutation.ts`) require `g.org_id = ? OR g.all_orgs = 1`.

Only fresh OAuth consent via `issueCode()` (`src/lib/server/mcp_oauth.ts`) inserts `all_orgs = 1` (while revoking the user's prior active grant for the same client and scope). Users who want user-wide coverage simply reconnect their AI client; revocation remains available in settings (`src/routes/org/[slug]/settings/ai-clients/+page.server.ts`).

## Consequences

- No connected AI client gains access to additional organizations without explicit re-consent.
- Grant queries and write guards must retain the `all_orgs` branch until all pre-0024 grants expire (90-day maximum lifetime in `src/routes/oauth/token/+server.ts`) or are revoked.
- The AI clients settings page (`src/routes/org/[slug]/settings/ai-clients/+page.svelte`) clearly labels user-wide grants separately from legacy org-bound grants.
