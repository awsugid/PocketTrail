# Expense review rules: where each one lives

Product rules (authoritative):

1. **Approval is per whole expense.** One bank transaction = one review request = one decision.
   Purposes carry documentation, never decisions; purpose pages link to the expense review.
2. **Responsible members cannot approve.** Anyone who is or ever was responsible for the expense,
   directly or through any purpose it was ever allocated to, is excluded. Approval permission alone is
   not enough.
3. **Zero eligible reviewers means blocked** (`no_eligible_reviewer`), never waived.
4. **Income never needs approval** (`not_required`); it is complete once explained.

## TypeScript (single homes)

| Rule | Home | Callers (adapters) |
|---|---|---|
| Who may decide, review state | `src/lib/server/expense_reviews.ts` `expenseReviews()` / `expenseReview()` | list, detail, My work, MCP |
| Atomic first-wins decision | `expense_reviews.ts` `decideExpense()` | page actions (`txns/review.ts`), MCP `approve_expense` / `request_expense_changes` |
| Status, label, tone, "needs your action", waiting | `src/lib/review_rules.ts` | `list_data.ts`, `ledger.ts`, `txns/queries.ts`, `mcp_read.ts`, `my_work.ts`, Svelte badges |
| Review queue / waiting-on-others | `expense_reviews.ts` `reviewQueueEntries()` / `waitingOnOthers()` | `my_work.ts` |
| Income-vs-expense sign test | `src/lib/domain.ts` `isIncome()` | everything |
| Legacy documentation owed (income notes, unallocated expenses) | `src/lib/domain.ts` `legacyDocumentationOwed()` | My work, digest, reminders |
| "The viewer" (active membership ids) | `src/lib/server/list_data.ts` `listViewer()` | list/ledger, purposes list, MCP |

## SQL objects that enforce review rules

These live in `migrations/0023_expense_reviews.sql` (and `0019_mcp_oauth.sql` for the delegation guard)
and are **not rewritten**; a rule change needs a new migration and a matching change in
`expense_reviews.ts`. The same list is the doc block at the top of `expense_reviews.ts`.

| Object | Rule it enforces |
|---|---|
| `expense_review_requests`, unique index `expense_review_active` | one active round per transaction; decisions preserved when a round is invalidated |
| trigger `expense_review_scope` | rule 4: requests exist only for expenses (`amount_minor<0`) in the same organization |
| view `expense_review_candidates` | who can review at all (active, non-invited, `ApproveTransactions`, not `ExplainOwnActions`) |
| views `expense_review_transaction_conflicts`, `expense_review_conflicts` | rule 2: current and former responsibles via transaction, splits, allocation overrides and purposes |
| table `expense_purpose_responsible_history`, triggers `expense_purpose_responsible_snapshot_delete` / `_update` | rule 2 survives reallocation (purpose members are snapshotted when an allocation leaves the expense) |
| view `expense_responsibility_gaps` | approval is refused while a responsible is gone and nobody active remains (change requests still allowed) |
| triggers `expense_review_invalidated`, `expense_review_txn_edit`, `expense_review_purpose_edit`, `expense_review_allocations_*`, `expense_review_purpose_responsibles_*`, `expense_review_purpose_responsible_history_*`, `expense_review_responsible_history_*`, `expense_review_transaction_splits_*`, `expense_review_documents_*` | any material change (explanation, evidence reason, amount, responsibility, allocations, purpose notes/name/kind, evidence set) invalidates the active round, resets the expense to `pending` and bumps the revision |
| `purposes.status` (cache) | written by `decideExpense`, submission and `expense_review_invalidated`; derived from the funded expenses' outcomes |
| `mcp_write_guard` (0019) | delegated writes re-check grant, token, scope and role inside the decision batch |

Historical purpose-level decisions stay readable (`purpose_audit`, `purposes.approval_*`,
`historical_approval_exemptions`) and are never promoted to a whole-expense decision.
