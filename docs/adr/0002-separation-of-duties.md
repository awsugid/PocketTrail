# 0002: Separation of duties for expense approval

## Status

Accepted

## Context

Community funds require an independent review before an expense is approved. Checking only the `ApproveTransactions` role permission would allow an organizer to approve their own spending, or bypass controls by reassigning responsibility or reallocating an expense to a different purpose immediately before deciding.

## Decision

Anyone who is or ever was responsible for an expense—directly on the transaction, via legacy `transaction_splits`, via an allocation override, or through any purpose the expense is or was allocated to—is excluded from deciding its review.

Eligibility is evaluated in one place: `expenseReviews()` and `decideExpense()` in `src/lib/server/expense_reviews.ts`, backed by SQL views `expense_review_candidates` and `expense_review_conflicts` (`migrations/0023_expense_reviews.sql`). Candidates must be active, non-invited members whose role grants `ApproveTransactions` and does not grant `ExplainOwnActions`. When an allocation is deleted or re-pointed, snapshot triggers persist the former purpose's responsibles into `expense_purpose_responsible_history` so reallocation cannot launder conflicts. Approval is also refused while an active responsibility gap exists (`expense_responsibility_gaps`), though change requests remain allowed.

When zero eligible reviewers remain, the review enters `no_eligible_reviewer` (`src/lib/review_rules.ts`) and stays blocked—never waived or auto-approved. See [expense-review-rules.md](../expense-review-rules.md) for the authoritative object map.

## Consequences

- Every UI badge, action queue, and MCP decision checks `viewerCanDecide` rather than a bare role permission (`src/lib/review_rules.ts`, `src/lib/server/mcp_write.ts`).
- Small organizations with only one approver can hit a blocked review when that member was involved in the expense; adding another active approver is the intended resolution, not an exemption.
- Reassigning or reallocating a previously responsible member never makes them eligible to approve that expense.
