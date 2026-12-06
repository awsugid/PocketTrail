# MCP interface

PocketTrail exposes finance tools over MCP (`POST /mcp`, OAuth 2.1 with PKCE; see `docs/deployment.md` for
the `MCP_OAUTH_CLIENTS` setup). One connection covers every organization the signed-in user belongs to;
permissions are checked per record in that record's own organization, and every call is attributed to AI.

## The contract lives in one place

- **`src/lib/server/mcp_contract.ts`** — every tool's name, OAuth scope, description, **input shape** and
  **output shape**. `tools/list` is generated from it (`inputSchema` *and* `outputSchema`, JSON Schema, strict:
  `additionalProperties: false`).
- **`src/lib/server/mcp_schema.ts`** — the small typed schema kit (`s.object`, `s.int`, `s.instant`, …) the
  contract is written in. The MCP layer here is a hand-written JSON-RPC handler: there is no MCP SDK or zod
  dependency, so the kit produces the JSON Schema, a runtime `validate()` and the TypeScript type from one
  definition.
- **`tests/mcp_contract.test.ts`** — calls every tool against seeded data and validates the real result against
  its output schema, for a multi-organization OAuth connection, a legacy single-organization OAuth grant
  (`all_orgs = 0`) and a legacy static credential. Rename or reshape a field in a service and this fails.

Successful results carry the payload twice, as the MCP spec recommends for tools with an `outputSchema`:
`content[0].text` (JSON string) and `structuredContent` (the same value, validated by `outputSchema`).
Error results (`isError: true`) are plain text with no `structuredContent`.

Reads return `{ "actorType": "AI", "data": … }`. Writes return `{ "actorType": "AI", "onBehalfOf", "org",
"transactionId", … }` directly.

## Naming rules (see AGENTS.md → Conventions)

| Kind | Form | Name ends in |
| --- | --- | --- |
| Money | integer minor units (100 minor = Rp 1) | `Minor` |
| Instant | ISO-8601 UTC string, e.g. `2026-01-31T09:05:00.000Z` | `At` |
| Calendar date | `YYYY-MM-DD` | `date` / `…Date` / `…On` |
| Duration | number | `Ms` / `Days` |

`amountMinor` is always positive; `direction` (`in`/`out`) carries the sign. Bank statement `time` is wall-clock
`HH:MM:SS` in Asia/Jakarta and pairs with `date`. Account-like digit runs in text are masked (`•••• 7890`).
Input parameters keep their wire names (`purpose_id`, `amount_minor`, `remove_tag`, and the `filters` query
string with `from`/`to`/`min`/`max`, where `min`/`max` are in **rupiah**); the echoed `selection` in list
results uses the output names below.

## Tools

| Tool | Scope | Output (`data` / result) |
| --- | --- | --- |
| `list_organizations` | any | `organizations[]` — id, slug, name, optional `logoUrl` (absolute URL; omitted when the organization has no logo), role, permissions, `can` |
| `finance_summary` | `finance:read` | per-organization ledger `summary` (never combined across organizations) |
| `list_transactions` | `finance:read` | `entries[]`, paging, `selection`, `organizations[]` (+ `summary`/`filterOptions` when one organization) |
| `transaction_details` | `finance:read` | one transaction with allocations, tags and full `review` |
| `list_purposes` | `purposes:read` | `entries[]`, paging, `selection`, `organizations[]` |
| `purpose_details` | `purposes:read` | one purpose with allocations, evidence, discussion, audit, linked expense reviews |
| `approve_expense`, `request_expense_changes` | `purposes:write` | `review` after the decision |
| `set_income_notes` | `income:write` | new `revision` |
| `allocate_transaction` | `purposes:write` | new `revision` |
| `set_transaction_tag` | `tags:write` | new `revision` |

A legacy static credential (no user, one organization) only has `finance_summary` and `transaction_details`,
with **unwrapped** summary/detail objects (no `org`, no `organizations`); its schemas are the contract's
`staticOutput`.

## Breaking changes to output field names

We are the only client, so these are plain renames with no transitional duplicates. Paths are relative to
`data` (reads) or the result (writes).

### Naming-rule sweep (this change)

| Tool(s) | Before | After |
| --- | --- | --- |
| `list_transactions` rows, `transaction_details`, `purpose_details.expenseReviews[]`, `approve_expense`, `request_expense_changes` | `review.requestedAt` — epoch-ms **number** | ISO-8601 string (or `null`) |
| `transaction_details`, `purpose_details.expenseReviews[]`, `approve_expense`, `request_expense_changes` | `review.decision.decidedAt` — epoch-ms **number** | ISO-8601 string |
| `finance_summary`, `list_transactions` (`summary.pocket`, `organizations[].summary.pocket`) | `pocket.balanceAsOf` | `pocket.balanceReportedAt` (still an ISO-8601 instant) |
| `list_transactions` | `selection.from`, `selection.to` | `selection.fromDate`, `selection.toDate` |
| `list_purposes` | `entries[].totalMinor` (duplicate of the next field) | removed; use `entries[].totalAllocatedMinor` |
| `purpose_details` | `createdAt`, `updatedAt`, `approvedAt`, `suppressedAt`, `evidence[].createdAt`, `messages[].createdAt`, `audit[].createdAt` — human-formatted strings (`"5 Jan 2026, 10:00"`, `"2026-01-05 10:00"`, Jakarta time) | ISO-8601 UTC instants (`"2026-01-05T03:00:00.000Z"`) |

Already compliant and unchanged: `amountMinor`, `balanceMinor`, `unallocatedMinor`, `allocatedMinor`,
`totalAllocatedMinor`, `incomeMinor`, `expenseMinor`, `netMinor`, `closingBalanceMinor`,
`needsActionAmountMinor`, `selection.minMinor`, `selection.maxMinor`, `pocket.balanceMinor`.

### Review consolidation (merged from `t3/single-source-rules`)

| Tool(s) | Before | After |
| --- | --- | --- |
| `approve_purpose`, `request_purpose_changes` | purpose-level decision tools | removed — approval is per whole expense (`approve_expense`, `request_expense_changes`) |
| `purpose_details` | `approval`, `can.approve`, `can.requestChanges` | removed — read `expenseReviews[].review` (`viewerCanDecide`) |

### Approval through reimbursement claims (ADR 0001 amendment)

| Tool(s) | Before | After |
| --- | --- | --- |
| `transaction_details`, `purpose_details.expenseReviews[]`, `approve_expense`, `request_expense_changes` | `review.decision.decidedBy` — always an identity | `ReviewIdentity` or **`null`**: null when the expense was approved through approved reimbursement claims at submission (no reviewer decided the payout) |
| same | — | `review.decision.basis` (`'reviewer'` \| `'claims'`), `review.decision.claimIds` (int[]; the claims a claims-basis approval relied on, `[]` otherwise), `review.decision.transferFeeMinor` (accepted transfer fee, 0..650000; 0 for reviewer decisions) |
| same | `excludedReviewers[].excludedReason`, `viewerIneligibleReason` enums | gain `'claimant_of_claim_purpose'` (a member who is the claimant of an allocated claim purpose) |

`approve_expense` / `request_expense_changes` are unchanged: approval through claims happens only on
submission in the web app, never through MCP.

### Additions (not breaking)

- `outputSchema` on every tool in `tools/list`; `structuredContent` on every successful result.
