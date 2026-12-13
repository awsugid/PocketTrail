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
| `list_transactions` | `finance:read` | `entries[]`, paging, `selection`, `organizations[]` (+ `summary`/`filterOptions` when one organization); filter `project=ID` |
| `transaction_details` | `finance:read` | one transaction with allocations, tags and full `review` |
| `list_purposes` | `purposes:read` | `entries[]` (each with `project` `{id,name}` or `null`), paging, `selection`, `organizations[]` |
| `purpose_details` | `purposes:read` | one purpose with `project`, allocations, evidence, discussion, audit, linked expense reviews |
| `approve_expense`, `request_expense_changes` | `purposes:write` | `review` after the decision |
| `set_income_notes` | `income:write` | new `revision` |
| `allocate_transaction` | `purposes:write` | new `revision` |
| `set_transaction_tag` | `tags:write` | new `revision` |
| `list_claims` | `claims:read` | `mine[]`, `pool[]` (redacted), `organizations[]` (`org`, `claims[]`) — see [Reimbursement claims](#reimbursement-claims) |
| `claim_details` | `claims:read` | one claim shaped by your role (`pool_reviewer` / `claimant` / `owner`) |
| `submit_claim` | `claims:write` | `claimId`, `status`, `duplicates` |
| `comment_on_claim` | `claims:write` | the posted `message` |
| `list_projects` | `projects:read` | `entries[]` (`org`, id, name, `startDate`, `endDate`, `moneyInMinor`, `moneyOutMinor`, `netMinor`, `purposeCount`), `organizations[]` — see [Projects](#projects) |
| `project_details` | `projects:read` | totals, per-purpose breakdown (recorded vs expected) and `ticketing` |
| `create_project`, `update_project` | `projects:write` | `projectId` |
| `set_purpose_project` | `projects:write` | `purposeId`, `projectId` (or `null`) |
| `sync_project_ticketing` | `projects:write` | the refreshed figures |
| `create_purpose` | `purposes:write` | `purposeId`, `projectId` (or `null`) |

A legacy static credential (no user, one organization) only has `finance_summary` and `transaction_details`,
with **unwrapped** summary/detail objects (no `org`, no `organizations`); its schemas are the contract's
`staticOutput`.

## Reimbursement claims

Four tools expose [reimbursement claims](../CONTEXT.md) (plan: [docs/plans/reimbursement-claims.md](plans/reimbursement-claims.md),
ADR [0012](adr/0012-cross-org-claim-pool.md)). They call the claim services in `src/lib/server/claims/`; no rule is
re-implemented in the MCP layer (`src/lib/server/mcp_claims.ts`). Every call is attributed to AI
(`claim_events.actor_type`, `claim_messages.actor_type`, `audit_events` with the OAuth client id).

**Scopes.** `claims:read` (`list_claims`, `claim_details`) and `claims:write` (`submit_claim`,
`comment_on_claim`). They are separate from the finance scopes and shown on the consent screen (the user can decline
them there). The 401 challenge (`WWW-Authenticate`) asks for every supported scope (nine, with the project scopes), so a **new** connection requests them
by default. A grant only carries the scopes it was consented with: existing grants never gain a claim tool until the
client reconnects. An authorization request with no `scope` parameter still defaults to `finance:read` only.
`scopes_supported` lists all nine. None of them can approve, decline or pay a claim.
A client configured in `MCP_OAUTH_CLIENTS` must have the claim scopes added to its `scopes` before it can request
them; clients identified by a metadata URL may request any supported scope.

**Who gets them.** Only user-wide connections (`all_orgs` grants). A legacy org-bound grant (ADR 0005) and a static
credential never see them, whatever scopes they carry. They take no `org` argument: claims are authorized per
user, not per organization record.

| Tool | Behaviour |
| --- | --- |
| `list_claims` | `mine` (your claims, newest first; `orgName` once an organization owns the claim), `pool` (waiting pooled claims, oldest first; empty unless you may approve expenses in some organization), `organizations` (claims owned by each organization where you may view transactions). Optional `status` filters `mine` and `organizations` (the pool is always waiting); optional `limit` (1–200, default 50) applies to each section. |
| `claim_details` | `role: 'pool_reviewer'` gets only the redacted pool projection in `pool`; `'claimant'` gets own claim, files, thread, history without reviewers' identities and own payout details; `'owner'` (member of the owning organization) also gets the claimant's `email`, the `purpose`, and masked payout details **only if you may approve expenses there**. A claim you may not see is `Claim not found.` |
| `submit_claim` | Files a claim for yourself in the pool. Input: `amount_minor`, `purchase_date`, `description`, optional `event_note`, `receipt_filename`, `receipt_base64`. Payout details come from the profile and must already be saved (`/account`). No Turnstile: the OAuth consent is the human check and the 10-open-claims cap limits abuse. Not idempotent. |
| `comment_on_claim` | Posts on the claim thread (claimant, or an owning-organization member who may view transactions) while an organization owns the claim and until it is closed. |

There is **no** tool to approve, decline, request changes on, pay or link a claim: reviewers decide in the web
app. `approve_expense` / `request_expense_changes` remain per whole expense.

**Redaction.** A `pool` item has exactly the keys of the web pool projection (`poolClaim` in `claims/pool.ts`;
the key set is pinned in `tests/claims_access.test.ts` and compared in `tests/mcp_contract.test.ts`): claimant
`name`, `avatarUrl`, `emailDomain`, `approvedClaimCount`, amount, date, description, note, `receipt`,
duplicate warning, instants. Never the full email, bank details, thread, file name or organization. Bank details
elsewhere are `accountNumberMasked` (`•••• 7890`). `receipt.url` and `files[].url` are web paths that open in a
browser while signed in; MCP cannot download receipts.

**Receipt upload.** `receipt_base64` is standard base64 (no `data:` prefix) of a PDF, PNG, JPEG or WEBP, at most
5 MB decoded; the type is checked by content (magic bytes), not by name. This is the one tool whose request is
large: the `/mcp` body limit is 16 KB, raised to about 7 MB only for connections that carry `claims:write`.

**Known limitation: claimant-only users cannot connect.** `mcp_grants.org_id` is `NOT NULL` and the consent
flow anchors every grant to a membership, so a user who is only a claimant (no organization) cannot authorize an
MCP client. Members of an organization can (and then act as claimants for their own claims). Lifting this needs a
non-additive grants change (ADR 0007) and is deferred.

### Additions (claims)

- `claims:read`, `claims:write` scopes (requested by the 401 challenge for new connections); tools `list_claims`, `claim_details`, `submit_claim`, `comment_on_claim`.
- `tools/list` entries may now omit the optional `org` argument (claim tools).

## Projects

Six tools expose [projects](../CONTEXT.md) (spec: [docs/projects.md](projects.md); ADRs [0013](adr/0013-projects-group-purposes-expected-amounts.md),
[0014](adr/0014-per-organization-ticketing-credential.md), [0015](adr/0015-manage-purposes-split-manage-projects.md)). Adapter:
`src/lib/server/mcp_projects.ts`, calling `src/lib/server/projects/*` and the purposes service; no rule is re-implemented.

**Scopes.** `projects:read` (`list_projects`, `project_details`) and `projects:write` (`create_project`,
`update_project`, `set_purpose_project`, `sync_project_ticketing`). `create_purpose` uses the existing `purposes:write`.
Both new scopes are on the consent screen and in the 401 challenge and `scopes_supported` (nine scopes now); existing
grants never gain them until the client reconnects. Clients in `MCP_OAUTH_CLIENTS` need them added to `scopes`.

**Scope plus permission.** A write needs the scope **and** the permission in the record's own organization:
`ManageProjects` for the four `projects:write` tools, `ManagePurposes` for `create_purpose` (and `ManageProjects` as well when
it sets `project_id`). Reads need `ViewTransactions`. `tools/list` offers a write only if the member holds its permission
in some accessible organization. For `create_project` / `create_purpose` (no record yet) pass `org` unless exactly one
accessible organization allows it. They work for legacy org-bound grants too, within their organization.

| Tool | Input (wire names) | Behaviour |
| --- | --- | --- |
| `list_projects` | optional `org` | Projects of every accessible organization (or the narrowed one). |
| `project_details` | `id` | `moneyInMinor`, `moneyOutMinor`, `netMinor` from allocations only; `purposes[]` with `kind`, `recordedMinor`, `expectedMinor`, `differenceMinor`, `expectedSource`, `expectedAt`, `ticketRole`; `ticketing` `{source (pretix\|manual\|null), pretixEventSlug, pretixCheckinListId, feePerTicketMinor, ticketsSold, checkOuts, syncedAt}`. |
| `create_project` | `name`, optional `start_date`, `end_date`, `notes`, `pretix_event_slug`, `pretix_checkin_list_id`, `fee_per_ticket_minor`, `tickets_sold`, `check_outs` | Returns `projectId`. |
| `update_project` | `id` + any of the above | Partial: omitted fields keep their value, `null` clears. |
| `set_purpose_project` | `purpose_id`, `project_id` (ID or `null`) | Move in or out; same organization only. |
| `create_purpose` | `name`, `kind`, optional `project_id` | Returns `purposeId`. |
| `sync_project_ticketing` | `id` | Pretix sync when the project has an event slug and check-in list, otherwise the manual calculation. Returns `source`, `collectedMinor`, `refundOwedMinor`, `paidTicketCount`/`checkOutCount`/`syncedAt` (null for manual). |

**Never exposed.** The Pretix token (and the connection itself) is web-only (ADR 0014): no tool reads or sets it, and it is
in no output or audit row. "Create project from tag" is web-only too. Project names and notes are untrusted data.
Writes are attributed to AI like the transaction writes: the service's own audit row (`project.created`, `project.updated`,
`project.purpose_moved`, `purpose.created`, `project.ticket_synced`, `project.ticket_figures_set`) carries `actor_type = 'AI'`,
`actor_id` NULL and the delegated user and client. There is no separate `ai.mcp.project_*` row.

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

- Projects: scopes `projects:read`, `projects:write`; tools `list_projects`, `project_details`, `create_project`, `update_project`, `set_purpose_project`, `sync_project_ticketing`, `create_purpose`.
- `list_transactions` / `list_purposes`: `project` filter (`project=ID`, repeatable; ID filter, so `org` is needed with several organizations) and `selection.project`; `list_purposes.entries[].project` and `purpose_details.project` (`{id, name}` or `null`).

- `outputSchema` on every tool in `tools/list`; `structuredContent` on every successful result.
