# Expense review rules: where each one lives

Product rules (authoritative):

1. **Approval is per whole expense.** One bank transaction = one review request = one decision.
   Purposes carry documentation, never decisions; purpose pages link to the expense review.
2. **Responsible members cannot approve.** Anyone who is or ever was responsible for the expense,
   directly or through any purpose it was ever allocated to, is excluded. Approval permission alone is
   not enough.
3. **Zero eligible reviewers means blocked** (`no_eligible_reviewer`), never waived.
4. **Income never needs approval** (`not_required`); it is complete once explained.
5. **An approved reimbursement claim covers its payout** ( [ADR 0001 amendment](adr/0001-whole-expense-approval.md#amendment-2026-12-06-approved-reimbursement-claims),
   [ADR 0012](adr/0012-cross-org-claim-pool.md)). At submission, a payout expense is approved **through claims**
   (`basis = 'claims'`, `outcome = 'approved'`, no deciding reviewer, `decided_by_membership_id` NULL) when all
   of these hold:
   - it has at least one allocation, and **every** allocation points to an expense purpose of this organization
     created from a claim (`purposes.claim_id`), not suppressed, whose claim is `approved` or `paid` and owned by
     this organization;
   - each allocation's amount **equals** its claim's amount, and no other transaction is allocated to any of
     those purposes;
   - the **transfer fee** = bank amount − allocations' total is between **0 and 650000 minor (Rp 6,500)**
     inclusive; it is stored in `expense_review_requests.transfer_fee_minor` and shown on the expense;
   - the usual gates pass: not suppressed, no responsibility gap, every purpose ready (evidence or Notes,
     an active responsible).

   The claims are linked in `expense_review_claims`. The claim approver may also be the payout's submitter or
   responsible member (accepted risk). Submission's "allocations must add up exactly" check is relaxed **only**
   when the payout is covered; otherwise exactness applies as before, so a remainder of 650001 minor, a
   mixed claim/non-claim payout with a remainder, or a partial payout with a remainder above the allowance is
   rejected. Anything else (amount mismatch, a non-claim purpose, a claim not approved or owned elsewhere, a
   purpose fed by another expense) gets a normal review in which claim approvers (responsible for the claim
   purposes) and a claimant who is a member (`claimant_of_claim_purpose`) are excluded. The coverage check
   runs again inside the write batch: if it no longer holds, an exact payout falls back to a normal round and
   a fee-bearing one is refused (409). It is still one request and one decision per expense, and a material
   edit invalidates a claims-basis round like any other.

## TypeScript (single homes)

| Rule | Home | Callers (adapters) |
|---|---|---|
| Who may decide, review state | `src/lib/server/expense_reviews.ts` `expenseReviews()` / `expenseReview()` | list, detail, My work, MCP |
| Atomic first-wins decision | `expense_reviews.ts` `decideExpense()` | page actions (`txns/review.ts`), MCP `approve_expense` / `request_expense_changes` |
| Approval through claims (rule 5) | `expense_reviews.ts` `claimCoverage()` (read, with a reason) / `approveThroughClaimsStatements()` (write, re-checks coverage in SQL) | submission (`txns/submission.ts`) and its submit gate (`txns/queries.ts` `can.submit`); never MCP |
| Status, label, tone, "needs your action", waiting | `src/lib/review_rules.ts` | `list_data.ts`, `ledger.ts`, `txns/queries.ts`, `mcp_read.ts`, `my_work.ts`, Svelte badges |
| Review queue / waiting-on-others | `expense_reviews.ts` `reviewQueueEntries()` / `waitingOnOthers()` | `my_work.ts` |
| Income-vs-expense sign test | `src/lib/domain.ts` `isIncome()` | everything |
| Legacy documentation owed (income notes, unallocated expenses) | `src/lib/domain.ts` `legacyDocumentationOwed()` | My work, digest, reminders |
| "The viewer" (active membership ids) | `src/lib/server/list_data.ts` `listViewer()` | list/ledger, purposes list, MCP |

## SQL objects that enforce review rules

These live in `migrations/0023_expense_reviews.sql` (and `0019_mcp_oauth.sql` for the delegation guard)
and are **not rewritten**; a rule change needs a new migration and a matching change in
`expense_reviews.ts`. The one rebuild so far is the conflicts view in
`migrations/0029_claim_review_conflicts.sql` (below); its schema companion is
`migrations/0028_reimbursement_claims.sql`. The same list is the doc block at the top of `expense_reviews.ts`.
The transfer-fee limit is `CLAIM_TRANSFER_FEE_MAX_MINOR` in `src/lib/claims.ts`, matching the column CHECK.

| Object | Rule it enforces |
|---|---|
| `expense_review_requests`, unique index `expense_review_active` | one active round per transaction; decisions preserved when a round is invalidated |
| trigger `expense_review_scope` | rule 4: requests exist only for expenses (`amount_minor<0`) in the same organization |
| view `expense_review_candidates` | who can review at all (active, non-invited, `ApproveTransactions`, not `ExplainOwnActions`) |
| views `expense_review_transaction_conflicts`, `expense_review_purpose_conflicts` (new in `0029`; D1 allows 5 terms per compound SELECT), `expense_review_conflicts` (rebuilt by `0029` as their union) | rule 2: current and former responsibles via transaction, splits, allocation overrides and purposes; rule 5: plus every membership (any state) of the claimant of a claim purpose the expense is allocated to, reason `claimant_of_claim_purpose` |
| table `expense_purpose_responsible_history`, triggers `expense_purpose_responsible_snapshot_delete` / `_update` | rule 2 survives reallocation (purpose members are snapshotted when an allocation leaves the expense) |
| view `expense_responsibility_gaps` | approval is refused while a responsible is gone and nobody active remains (change requests still allowed) |
| triggers `expense_review_invalidated`, `expense_review_txn_edit`, `expense_review_purpose_edit`, `expense_review_allocations_*`, `expense_review_purpose_responsibles_*`, `expense_review_purpose_responsible_history_*`, `expense_review_responsible_history_*`, `expense_review_transaction_splits_*`, `expense_review_documents_*` | any material change (explanation, evidence reason, amount, responsibility, allocations, purpose notes/name/kind, evidence set) invalidates the active round, resets the expense to `pending` and bumps the revision |
| `purposes.status` (cache) | written by `decideExpense`, submission and `expense_review_invalidated`; derived from the funded expenses' outcomes |
| `expense_review_requests.basis` / `transfer_fee_minor`, table `expense_review_claims`, `purposes.claim_id`, `claims` (`0028`; plan: [plans/reimbursement-claims.md](plans/reimbursement-claims.md)) | rule 5: a claims-basis round records the claims it relied on and the accepted transfer fee (0..650000 minor); existing rounds are `basis = 'reviewer'` |
| claimant exclusion in `expense_review_conflicts` (`0029`) | rule 5: a claimant who is a member cannot review their own payout; the claim approver is already excluded as responsible for the claim purpose |
| `mcp_write_guard` (0019) | delegated writes re-check grant, token, scope and role inside the decision batch |

Historical purpose-level decisions stay readable (`purpose_audit`, `purposes.approval_*`,
`historical_approval_exemptions`) and are never promoted to a whole-expense decision.
