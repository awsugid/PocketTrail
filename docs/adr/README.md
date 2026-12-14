# Architecture Decision Records

Short, durable records of product and technical decisions in PocketTrail. For the
code-level map of expense review rules (TypeScript homes and SQL views/triggers),
see [expense-review-rules.md](../expense-review-rules.md). For domain terms, see
[CONTEXT.md](../../CONTEXT.md). For the MCP tool contract see [mcp.md](../mcp.md), and for
contributor conventions (units in names, one MCP contract, tests) see [AGENTS.md](../../AGENTS.md). For translations see [i18n.md](../i18n.md).

| ADR | Title | Status |
|---|---|---|
| [0001](0001-whole-expense-approval.md) | Approval is per whole expense, not per purpose | Accepted |
| [0002](0002-separation-of-duties.md) | Separation of duties for expense approval | Accepted |
| [0003](0003-income-never-requires-approval.md) | Income never requires approval | Accepted |
| [0004](0004-user-wide-mcp-live-per-org-isolation.md) | User-wide MCP connections with live per-organization isolation | Accepted |
| [0005](0005-legacy-org-bound-mcp-grants.md) | Legacy org-bound MCP grants stay org-bound | Accepted |
| [0006](0006-retire-legacy-purpose-level-review.md) | Retire legacy purpose-level review while preserving history | Accepted |
| [0007](0007-config-secrets-and-additive-migrations.md) | Non-secret config in wrangler.toml, secrets in dashboard, validated config, additive D1 migrations | Accepted |
| [0008](0008-money-minor-units-and-unit-named-fields.md) | Money as integer minor units and unit-carrying field names | Accepted |
| [0009](0009-pre-auth-privacy-and-return-paths.md) | Pre-auth pages never name an organization; return paths travel in cookies | Accepted |
| [0010](0010-organization-logo.md) | Organization logo: hash-addressed public image in R2, strict upload validation | Accepted |
| [0011](0011-bahasa-indonesia-default-ui-paraglide.md) | Bahasa Indonesia default UI with per-user English; Paraglide; MCP stays English | Accepted |
| [0012](0012-cross-org-claim-pool.md) | Reimbursement claims wait in one cross-organization pool | Accepted |
| [0013](0013-projects-group-purposes-expected-amounts.md) | Projects group purposes; expected amounts never count as money | Accepted |
| [0014](0014-per-organization-ticketing-credential.md) | Per-organization ticketing credential | Accepted |
| [0015](0015-manage-purposes-split-manage-projects.md) | ManagePurposes split from DocumentTransactions; ManageProjects requires ManagePurposes | Accepted |
| [0016](0016-offsetting-transfer-ignore.md) | Paired zero-sum ignore for offsetting transfers | Accepted |
