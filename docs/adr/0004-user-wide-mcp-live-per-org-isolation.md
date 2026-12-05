# 0004: User-wide MCP connections with live per-organization isolation

## Status

Accepted

## Context

Organizers often belong to multiple AWS User Group organizations. Requiring a separate MCP server configuration and OAuth flow per organization created unnecessary setup friction in AI clients (Claude Code, Cursor, Zed). At the same time, pooling data across organizations without strict boundaries risks cross-org privilege leakage or misleading combined financial figures.

## Decision

A single OAuth MCP connection covers every organization where the signed-in user currently holds an active, joined membership with `ViewTransactions` (and without `ExplainOwnActions`), evaluated live on every request by `accessibleOrgs()` (`src/lib/server/mcp_orgs.ts`) via `userTenantContexts()` (`src/lib/server/cross_org_work.ts`).

Each organization is assembled into its own `TenantContext` (`src/lib/server/auth.ts`) from that organization's membership and role rows only—a permission held in one organization never applies in another. Every read and write checks OAuth scopes and resolves the target record to its owning organization (`recordOrg()` in `src/lib/server/mcp_orgs.ts`, `mcpWrite()` in `src/lib/server/mcp_write.ts`), with D1 write batches re-verifying live grant, token, scope, and org membership via `mcp_write_guard` (`src/lib/server/expense_reviews.ts`, `src/lib/server/txns/mutation.ts`).

Clients inspect live coverage with `list_organizations`, can pass an optional `org` (slug or numeric ID) to narrow any tool, and receive an `org` reference on every returned item (`src/lib/server/mcp_read.ts`). Financial summaries (`finance_summary` and list summaries) are always reported per organization and never summed across organizations. The tool names, scopes and input/output shapes behind this, including the `org` reference on every item, are declared once in `src/lib/server/mcp_contract.ts` (schema kit `src/lib/server/mcp_schema.ts`) and described for clients in [docs/mcp.md](../mcp.md).

## Consequences

- Joining or leaving an organization, or changing a role, takes effect immediately on the next MCP call with no re-authentication.
- Organization-specific ID filters (`tag`, `responsible`, `actor`, `purpose`) require `org` when multiple organizations are accessible; unknown or inaccessible organizations and records return uniform `404` responses.
- `tests/mcp_contract.test.ts` and `tests/mcp_cross_org.test.ts` exercise each tool for a multi-organization connection, a legacy single-organization grant ([0005](0005-legacy-org-bound-mcp-grants.md)) and a static credential.
- Every MCP read and write records durable `AI` attribution in `audit_events` per touched organization (`src/lib/server/mcp.ts`).
