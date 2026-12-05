# 0001: Approval is per whole expense, not per purpose

## Status

Accepted

## Context

A single outgoing bank transaction can be split across multiple purposes via `allocations`. Under the earlier per-purpose review model, individual purposes could be approved independently, leaving a bank transaction partially approved or out of sync with its bank total and evidence set. Maintainers also had to reconcile conflicting statuses across transactions, splits, and purposes.

## Decision

Approval applies to the whole bank expense: one bank transaction has at most one active review request (`expense_review_requests`, enforced by partial unique index `expense_review_active`) and one committed decision (`approved` or `changes_requested`).

Submitting an expense (`src/lib/server/txns/submission.ts`) verifies exact allocation totals and purpose readiness, then opens a review request pinned to the transaction's `revision`. Any single eligible reviewer decides through `decideExpense()` (`src/lib/server/expense_reviews.ts`). The atomic `UPDATE` checks `(requestId, revision)` and `outcome IS NULL`, so the first committed decision wins and stale or concurrent attempts fail with `409`.

Any material edit—to explanation, evidence-unavailable reason, amount, responsibility, allocations, purpose name/notes/kind, or the evidence set—invalidates the active round via triggers in `migrations/0023_expense_reviews.sql`, resets the expense and its expense purposes to `pending`, and bumps `revision` so review reopens cleanly. Comments and non-material touches do not reopen review. See [expense-review-rules.md](../expense-review-rules.md) for the full map of TypeScript homes and SQL objects.

## Consequences

- Ledger lists, detail pages, My work, and MCP tools share one review projection (`src/lib/server/expense_reviews.ts`) and derived status vocabulary (`src/lib/review_rules.ts`).
- Purposes hold documentation and cache derived status (`purposes.status`), never independent approval decisions.
- Changing review semantics requires updating both `src/lib/server/expense_reviews.ts` and a new migration for the SQL views and triggers.
