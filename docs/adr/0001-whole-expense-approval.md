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

## Amendment (2026-12-06): approved reimbursement claims

Status: Accepted, with [ADR 0012](0012-cross-org-claim-pool.md).

An approved reimbursement claim is a decision on the same money its payout later moves, taken by an eligible
reviewer before the payout exists. Reviewing the payout again would ask the same question twice and, because
the claim approver becomes the claim purpose's responsible member, could leave a small organization with no
eligible reviewer at all.

**Decision.** A payout expense is approved **through claims**, with no second review, when, at submission:

- every allocation of the expense points to a purpose created from a reimbursement claim (`purposes.claim_id`)
  whose claim is approved or paid and owned by the expense's organization;
- each allocation's amount equals its claim's amount, and the bank amount equals the allocations' total or
  exceeds it by at most Rp 6,500 (650,000 minor), the **transfer fee**, which is recorded and shown on the
  expense as such (organizations usually pay with fee-free transfers, so this is an edge case);
- no other expense is allocated to any of those claim purposes; and
- the usual gates still pass (suppression, responsibility gaps, purpose readiness).

The round is still one `expense_review_requests` row with one committed `approved` outcome, so "one bank
transaction, one review, one decision" holds; it records `basis = 'claims'` and links the claims it relied on
instead of a deciding reviewer. Any mismatch (a difference above the fee allowance or below the claims' total, a partial payout, a non-claim
purpose, a claim not yet approved) falls back to a normal review, in which the claim approvers are excluded
as responsible members ([ADR 0002](0002-separation-of-duties.md), unchanged) and so is the claimant if they
are a member. The same person may approve a claim and make (or be responsible for) its payout transfer; that
does not block approval through claims. A material edit invalidates a claims-basis round exactly like any other round.

**Consequences.** `expenseReviews()` and the MCP `review.decision` shape gain a basis and the relied-on claims;
`decideExpense()` is unchanged; the claims path is a separate function in `src/lib/server/expense_reviews.ts`
with its own guarded batch, documented in [expense-review-rules.md](../expense-review-rules.md).
