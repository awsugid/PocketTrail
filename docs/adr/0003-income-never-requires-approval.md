# 0003: Income never requires approval

## Status

Accepted

## Context

Incoming community funds (sponsorships, event ticket payouts, refunds, incoming transfers) need organizer-authored notes identifying the source, but they do not represent an outflow of community money needing second-person spending approval. Routing income through approval queues added reviewer noise and created edge-case ambiguity around zero-amount or incoming statement rows.

## Decision

Any bank transaction with `amount_minor >= 0` is treated as income by the single sign predicate `isIncome()` in `src/lib/domain.ts`, and income never enters the expense review workflow.

In `src/lib/server/expense_reviews.ts`, income always projects review state `not_required` with `viewerCanDecide: false`. Derived status in `transactionStatus()` (`src/lib/review_rules.ts`) is `complete` once `incomeComplete()` sees a non-blank explanation, and `needs_details` otherwise; supporting documents are optional. Enforcement spans every layer:

- Database: trigger `expense_review_scope` (`migrations/0023_expense_reviews.sql`) aborts inserting a review request unless `amount_minor < 0`.
- Server actions: `submitDocumentation()` (`src/lib/server/txns/submission.ts`) and `decideExpense()` (`src/lib/server/expense_reviews.ts`) reject income with `400`.
- MCP: `set_income_notes` (`src/lib/server/mcp_write.ts`) updates income notes only and rejects expenses.

## Consequences

- Income leaves My work (`src/lib/server/my_work.ts`) and weekly digests (`src/lib/server/settings.ts`) as soon as an active member in the organization's income-responsibility role—or the pocket owner, via `incomeRecipients()` in `src/lib/domain.ts`—saves notes.
- Approval queues contain outgoing expenses only, and every surface distinguishes `complete` (income) from `approved` (expense) via `STATUS_PRESENTATION` (`src/lib/review_rules.ts`).
- Callers must use `isIncome()` rather than ad-hoc comparisons against `0` so zero-amount rows stay consistent everywhere.
