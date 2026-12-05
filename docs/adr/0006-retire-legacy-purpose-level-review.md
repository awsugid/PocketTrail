# 0006: Retire legacy purpose-level review while preserving history

## Status

Accepted

## Context

Before whole-expense review ([0001](0001-whole-expense-approval.md)), organizers could approve or request changes on individual purposes through web actions, domain helpers, and MCP tools (`approve_purpose`, `request_purpose_changes`). Keeping a parallel purpose-level decision path alongside whole-expense review risked split-brain approval states and offered a way around whole-expense separation-of-duties checks.

## Decision

All purpose-level decision surfaces are retired:

- MCP removes `approve_purpose` and `request_purpose_changes`, exposing only `approve_expense` and `request_expense_changes`. The tool list and their schemas are defined once in the MCP contract (`EXPENSE_REVIEW_TOOLS` in `src/lib/server/mcp_contract.ts`), served by `src/lib/server/mcp.ts` and executed by `src/lib/server/mcp_write.ts`; the removal is recorded in [docs/mcp.md](../mcp.md).
- Purpose routes and services remove `approve`, `requestChanges`, and `reviewPurpose` (`src/routes/org/[slug]/purposes/[id]/+page.server.ts`, `src/lib/server/purposes.ts`).
- Legacy domain helpers `approveTransaction` and `requestChanges` are removed from `src/lib/domain.ts`, and transaction routes expose only `approveExpense` and `requestExpenseChanges` (`src/lib/server/txns/review.ts`).

Historical purpose-level decisions stay readable as audit history in `purpose_audit`, `purposes.approval_*`, and `historical_approval_exemptions` (`src/lib/server/purposes/detail.ts`), and are never synthesized or promoted into whole-expense approvals. During migration (`migrations/0023_expense_reviews.sql`), only fully allocated expenses whose every purpose was already approved were carried forward as decided expense reviews; partial or pending purpose decisions remained history only. Purpose pages link directly to the funding expense reviews instead. See [expense-review-rules.md](../expense-review-rules.md).

## Consequences

- Exactly one decision path exists (`decideExpense()` in `src/lib/server/expense_reviews.ts`), guarded by regression tests in `tests/purposes_retired_review.test.ts`.
- Historical audit trails remain intact and visible without rewriting past records.
- `purposes.status` serves strictly as a derived cache of funded expenses' review outcomes, updated on submission, decision, and invalidation.
