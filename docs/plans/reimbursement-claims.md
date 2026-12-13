# Plan: reimbursement claims

Status: accepted design, not yet implemented (2026-12-06). Decisions: [ADR 0012](../adr/0012-cross-org-claim-pool.md) (cross-org claim pool),
[ADR 0001 amendment](../adr/0001-whole-expense-approval.md#amendment-2026-12-06-approved-reimbursement-claims)
(approval through claims). Terms: [CONTEXT.md](../../CONTEXT.md) (Claimant, Reimbursement claim, Claim status,
Claim pool, Possible duplicate). Code and docs say "reimbursement claim" / `claim`; the UI says "reimburse".

This plan is grounded in the code at `9208768` (`main`, which now includes the Paraglide i18n foundation:
ADR 0011, [docs/i18n.md](../i18n.md), `migrations/0027_user_language.sql` adding `users.language`, and the
`/account` Profile page). File references are to that tree. Answers to the design's open questions from
2026-12-06 are folded in; the remaining questions are in §8.

## 1. What is being built (one paragraph)

Any signed-in user submits a claim (one receipt, amount, purchase date, description, optional "Buat acara
apa?" note, payout details from their profile) behind Turnstile. It lands in the claim pool, which every user
holding `ApproveTransactions` somewhere can see (redacted). A reviewer ignores, declines, approves or requests
changes; the last two move the claim into one of the reviewer's organizations. Approval creates an expense
purpose there (receipt as evidence, approver responsible, payout details snapshotted). Attaching transfer proof
marks the claim paid. When the bank payout is imported and allocated to claim purposes with matching amounts,
submitting it approves it through the claims. Claimant and owning organization share a per-claim thread; email
goes out on submit, decision, payout and in the weekly digest; MCP gets read, submit and comment tools.

## 2. Constraints found in the existing code (read before designing anything)

These shape the data model; each is a reason a "just reuse X" idea fails.

| Existing thing | Constraint | Consequence for claims |
| --- | --- | --- |
| `documents` (`0001_init.sql`) | `org_id NOT NULL`, `uploaded_by_membership_id NOT NULL` | A pooled receipt has neither: claim files need their own table (`claim_files`). On approval, a `documents` row is added for the purpose (see §3.4). |
| `notification_outbox` (`0001`, `0004`, `0013`, `0014`) | `org_id NOT NULL`, `to_membership_id NOT NULL`; `deliverOutbox()` runs per org (`notification_mail.ts`) | Claimant has no membership, pool events have no org: a separate `claim_outbox`. |
| `email_log` (`0022`) | `org_id NOT NULL`; Email history is per org (`ViewEmailHistory`) | Pool-stage claim email (declined in pool, expired, "new claim" to reviewers) has no org. Log those in `claim_outbox` itself (sent/failed columns); log org-stage claim email in `email_log` under the owning org. |
| `purpose_messages` (`0014`) | `author_membership_id NOT NULL` | Claimant can't post there: a separate `claim_messages` thread. |
| `mcp_grants` (`0019`) | `org_id NOT NULL`; `issueCode()` anchors every grant, even user-wide ones, to a `TxnCtx` (`mcp_oauth.ts`) | A claimant with zero memberships cannot connect an MCP client. Making `org_id` nullable is a table rebuild (not additive, ADR 0007). See §3.9. |
| `accessibleOrgs()` (`mcp_orgs.ts`) | orgs with `ViewTransactions`, not `ExplainOwnActions` | Pool and claimant MCP tools must not depend on it; they authorize per user. |
| `expense_review_requests` (`0023`) | `requested_by_membership_id NOT NULL` with scope trigger; `decided_by_membership_id` nullable; outcome check `approved`/`changes_requested` | A claims-basis round can be inserted with the submitter as requester and `decided_by` NULL. `ExpenseReview.decision.decidedBy` is typed non-null in `expense_reviews.ts` and in the MCP contract: that shape must change (§3.6). |
| `decideExpense()` UPDATE | requires the decider in `expense_review_candidates` and **not** in `expense_review_conflicts` | The claim approver is responsible for the claim purpose, hence a conflict: approval through claims cannot reuse `decideExpense()`; it needs its own guarded statements. |
| `expense_review_documents_*` triggers | fire only for `kind='evidence'` | A transfer-proof document stored with another `kind` never invalidates a round. Good: store transfer proof in `claim_files`, or in `documents` with `kind='transfer_proof'`, never as `evidence`. |
| `expense_review_allocations_*` triggers | any allocation change invalidates the active round | Allocating the payout before submission is fine; the claims-basis round is opened at submission, after allocation. |
| ADR 0009 | no organization named to non-members | Claimant sees the owning org's name only after it owns the claim (ADR 0012 §6). Pool and claimant pages before that never name an org. |
| `sniffDocType()` (`purposes/evidence.ts`) | PDF, PNG, JPEG only, 10 MB elsewhere | Receipts also accept WEBP (`RIFF….WEBP` magic), 5 MB max: add a claim-specific `sniffReceiptType()` that extends it, so purpose/transaction evidence acceptance does not change silently. A receipt copied to purpose evidence may then be `image/webp`; check the document route and previews render it. iOS Safari transcodes HEIC to JPEG for `<input accept="image/*">`. |
| `runScheduled()` (`scheduled.ts`) | loops only orgs with `notifications_enabled = 1`; one `scheduled_runs` row per run, job `DIGEST_JOB` | Expiry must run regardless of org notification settings: a second job step with its own `scheduled_runs` row (job `claims`). |
| `users` (`0001`, `0006`, `0027`) | already has `picture` (Google avatar) and `language` (`id`/`en`, NULL = default Indonesian) | Payout columns are added next to them; claim email uses `language` for the recipient's locale (ADR 0011). |
| `/` (`routes/+page.server.ts`) | users with no org go to `/orgs` | Claimant landing needs a home: `/reimburse`. `/orgs` gains an "Ajukan reimburse" entry. |

## 3. Design

### 3.1 Data model (additive migration `migrations/0028_reimbursement_claims.sql`)

All new tables and nullable/defaulted columns; the deployed Worker ignores them (ADR 0007). Epoch ms in rows,
`*_minor` money, converted at the boundary with `isoAt()`.

```sql
-- Payout details on the profile (prefill; snapshotted on the claim at approval).
-- users already has picture (0006) and language (0027).
ALTER TABLE users ADD COLUMN payout_bank_name TEXT;
ALTER TABLE users ADD COLUMN payout_account_number TEXT;
ALTER TABLE users ADD COLUMN payout_account_holder TEXT;
ALTER TABLE users ADD COLUMN payout_updated_at INTEGER;

CREATE TABLE claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claimant_user_id TEXT NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  purchase_date TEXT NOT NULL,              -- YYYY-MM-DD (Asia/Jakarta)
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 500),
  event_note TEXT NOT NULL DEFAULT '',      -- "Buat acara apa?"
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting','changes_requested','approved','paid','declined','expired','withdrawn')),
  org_id INTEGER REFERENCES organizations(id),        -- NULL = in the pool
  purpose_id INTEGER REFERENCES purposes(id),         -- set on approval
  taken_by_membership_id INTEGER REFERENCES memberships(id),  -- who moved it into org_id
  taken_at INTEGER,
  decided_by_membership_id INTEGER REFERENCES memberships(id),
  decided_by_user_id TEXT REFERENCES users(id),       -- pool decline has no org
  decided_at INTEGER,
  decision_note TEXT NOT NULL DEFAULT '',
  payout_bank_name TEXT, payout_account_number TEXT, payout_account_holder TEXT,  -- snapshot at approval
  paid_at INTEGER, paid_by_membership_id INTEGER REFERENCES memberships(id),
  submitted_at INTEGER NOT NULL,            -- first submission
  resubmitted_at INTEGER,                   -- latest resubmission
  changes_requested_at INTEGER,             -- latest change request (starts the 30-day clock)
  expires_at INTEGER,                       -- pooled: submitted_at + 30 d; changes requested: last claimant
                                            -- response or change request + 30 d; NULL otherwise
  reminded_at INTEGER,                      -- day-23 reminder sent for the current change request
  closed_at INTEGER,                        -- declined / expired / withdrawn
  revision INTEGER NOT NULL DEFAULT 1,
  mutation_token TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (org_id IS NOT NULL OR status IN ('waiting','declined','expired','withdrawn')),
  CHECK (purpose_id IS NULL OR status IN ('approved','paid'))
);
CREATE INDEX claims_pool ON claims(submitted_at) WHERE org_id IS NULL AND status = 'waiting';
CREATE INDEX claims_expiring ON claims(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX claims_org ON claims(org_id, status) WHERE org_id IS NOT NULL;
CREATE INDEX claims_claimant ON claims(claimant_user_id, status);
CREATE INDEX claims_dupe ON claims(claimant_user_id, amount_minor, purchase_date);
CREATE UNIQUE INDEX claims_purpose ON claims(purpose_id) WHERE purpose_id IS NOT NULL;

-- Receipts (and their replacements on revision) and transfer proof.
CREATE TABLE claim_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  kind TEXT NOT NULL CHECK (kind IN ('receipt','transfer_proof')),
  r2_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0,
  uploaded_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX claim_files_of ON claim_files(claim_id, kind) WHERE superseded = 0;
CREATE INDEX claim_files_hash ON claim_files(sha256) WHERE kind = 'receipt';

CREATE TABLE claim_messages (            -- claimant + owning org only
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  author_user_id TEXT NOT NULL REFERENCES users(id),
  author_membership_id INTEGER REFERENCES memberships(id),  -- NULL for the claimant
  body_md TEXT NOT NULL,
  actor_type TEXT NOT NULL DEFAULT 'human',                 -- 'AI' via MCP comment_on_claim
  created_at INTEGER NOT NULL
);
CREATE INDEX claim_messages_of ON claim_messages(claim_id, id);

CREATE TABLE claim_events (              -- claim history (submit, resubmit, take, decide, pay, withdraw, expire)
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  actor_user_id TEXT REFERENCES users(id),                  -- NULL for cron
  org_id INTEGER REFERENCES organizations(id),
  action TEXT NOT NULL,
  previous_status TEXT, new_status TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  actor_type TEXT NOT NULL DEFAULT 'human', client_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX claim_events_of ON claim_events(claim_id, id);

CREATE TABLE claim_outbox (              -- user-addressed claim email; org_id NULL for pool stage
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                     -- claim_submitted|claim_decided|claim_paid|claim_expired|claim_reminder|claim_message
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  to_user_id TEXT NOT NULL REFERENCES users(id),
  org_id INTEGER REFERENCES organizations(id),
  created_at INTEGER NOT NULL, sent_at INTEGER, cancelled_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  skipped_reason TEXT                     -- e.g. 'opted_out', 'daily_cap' (set with cancelled_at)
);
CREATE INDEX claim_outbox_due ON claim_outbox(created_at) WHERE sent_at IS NULL AND cancelled_at IS NULL;

-- Purpose born from a claim (one-to-one); drives approval through claims.
ALTER TABLE purposes ADD COLUMN claim_id INTEGER REFERENCES claims(id);
CREATE UNIQUE INDEX purposes_claim ON purposes(claim_id) WHERE claim_id IS NOT NULL;

-- Approval through claims (ADR 0001 amendment).
ALTER TABLE expense_review_requests ADD COLUMN basis TEXT NOT NULL DEFAULT 'reviewer'
  CHECK (basis IN ('reviewer','claims'));
-- Transfer fee accepted on a claims-basis round (0 when none; at most 650000 minor = Rp 6,500).
ALTER TABLE expense_review_requests ADD COLUMN transfer_fee_minor INTEGER NOT NULL DEFAULT 0
  CHECK (transfer_fee_minor BETWEEN 0 AND 650000);
CREATE TABLE expense_review_claims (
  request_id TEXT NOT NULL REFERENCES expense_review_requests(id),
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  PRIMARY KEY (request_id, claim_id)
);
```

- **Ignore** reuses `user_dismissals` (`0021`) with key `claim:<id>`; no new table.
- **"Buat acara apa?" memory** is the claimant's latest claim's `event_note`; no column.
- **Claimant exclusion** in normal payout review needs the conflicts view to also return the claimant's
  membership for expenses allocated to their claim purpose. Views can be dropped and recreated without
  breaking the old Worker (same columns, more rows), but this is the one non-purely-additive statement in the
  migration: put it in its own file `0029_claim_review_conflicts.sql` so a review can see it in isolation, and
  update the doc block in `expense_reviews.ts` and `docs/expense-review-rules.md` in the same commit.
- Name columns keep the house style; the D1 → boundary mapping lives in one `claims/rows.ts`.

### 3.2 Authorization (new `src/lib/server/claims/access.ts`)

No change to `permissions.ts`'s per-org rule. Three predicates, all computed live per request:

- **claimant(claim)**: `claim.claimant_user_id === login.user.id`. Needs only `requireLogin`.
- **poolReviewerOrgs(login)**: the user's `TenantContext`s (from `userTenantContexts()` in
  `cross_org_work.ts`) where `ctx.can('ApproveTransactions')` and the membership is joined and not removed
  (`permissionsFor()` already collapses `ExplainOwnActions` roles). Non-empty means "can see the pool"; the
  list is also the org picker for Approve / Request changes.
- **ownerCtx(claim)**: when `claim.org_id` is set, the viewer's `TenantContext` for that org. View, thread and
  bank snapshot and the claimant's full email need `ViewTransactions`; deciding needs `ApproveTransactions`;
  transfer proof may be attached by the claim's approver (`decided_by_membership_id`, while still an active
  member) or by any member of the owning org with `DocumentTransactions`.

Rules enforced in the SQL of each write, not only in TypeScript (first-wins CAS, like `decideExpense()`):

- take (approve / request changes from the pool): `WHERE id=? AND org_id IS NULL AND status='waiting' AND
  revision=? AND claimant_user_id <> ?me` plus an `EXISTS` that `?membership` is an active, non-invited
  membership of `?org` whose role grants `ApproveTransactions` and not `ExplainOwnActions` (reuse the
  `expense_review_candidates` view: same definition).
- decide in org (resubmitted claim): same, with `org_id = ?org`.
- decline: pool → any pool reviewer; owned → owning org approver; never the claimant.
- withdraw: claimant, `status IN ('waiting','changes_requested')`.
- reject after approval (org only): `status='approved'` and no allocation from an expense to the purpose yet
  (otherwise "remove the allocation first"); sets `declined`, leaves the purpose (marked suppressed with the
  reason) so ledger history stays explainable.
- open-claim cap: the submit `INSERT … SELECT … WHERE (SELECT COUNT(*) FROM claims WHERE claimant_user_id=?
  AND status IN ('waiting','changes_requested')) < 10`.

Pool projection is a single function, `poolClaim(row)`, returning only: id, claimant name, Google avatar URL
(`users.picture` through `googlePicture()`), email domain (`@gmail.com`, the part after the last `@`, lowercased),
count of the claimant's previously approved-or-paid claims (all orgs), amount, purchase date, description, note,
receipt file URL, duplicate flags, submitted/expires instants. A unit test asserts the key set (no full email,
no payout fields), and the runtime e2e asserts the HTML of `/reimburse/masuk` never contains the seeded full
email or account number. Org-stage projections (`/reimburse/[id]` and `/org/[slug]/reimburse` for owning-org
members) add the full email.

### 3.3 Routes and pages

Top-level, org-free paths (ADR 0009: no org named before ownership). Indonesian slugs are fine because they are
the UI language; code names stay English.

| Route | Who | What |
| --- | --- | --- |
| `/reimburse` | any signed-in user | "Reimburse kamu": list of own claims with status chips, "Ajukan reimburse" button. Landing for users with no org (link from `/orgs` and from the `/` redirect when the user has no org). |
| `/reimburse/baru` | any signed-in user | Claim form: receipt first (`<input type="file" accept="image/*,application/pdf" capture="environment">` on mobile), then amount / date / description / "Buat acara apa?" (prefilled from last claim), then payout details (prefilled; "simpan ke profil" on first entry), Turnstile widget, submit. Success state with "+ Tambah struk lain" that keeps note and payout details. Duplicate warning shown after upload/submit ("Mungkin dobel"), non-blocking. |
| `/reimburse/[id]` | claimant; owning org members | Claim detail: status, receipt, decision note, thread, revise form when "Perlu revisi" (replace receipt, edit fields, Turnstile), withdraw. Org members additionally see bank snapshot, "rekening berubah" (live profile differs from snapshot: show both, approver picks which to snapshot), transfer-proof upload, link to the purpose. |
| `/reimburse/masuk` | pool reviewers | "Reimburse masuk": pooled claims (minus those the viewer ignored), each showing avatar, name, `@domain` and "N reimburse disetujui" next to the claim, with Setujui · Minta revisi · Tolak · Lewati; Setujui / Minta revisi open an org picker limited to `poolReviewerOrgs`. Own claims shown read-only ("ini punya kamu"). |
| `/reimburse/files/[fileId]` | claimant; owning org members; pool reviewers for receipts of pooled claims | Streams a `claim_files` object from R2 with `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` for images/PDF, `private, no-store`. Authorization per file, uniform 404. |
| `/org/[slug]/reimburse` | org members with `ViewTransactions` | The org's claim queue (resubmitted, approved-unpaid, paid) with the same row component. |
| `/org/[slug]/purposes/[id]` (existing) | as today | Shows "Dari reimburse #123 (Budi)" when `purposes.claim_id` is set, a link to the claim, the paid state, and the transfer-proof action. |
| `/account` (existing Profile page) | the user | New sections: payout details ("Rekening buat reimburse") and notification preferences (§3.13). |

Server logic lives in `src/lib/server/claims/` (`submit.ts`, `pool.ts`, `decide.ts`, `pay.ts`, `thread.ts`,
`files.ts`, `dupes.ts`, `expire.ts`, `notify.ts`, `rows.ts`, `access.ts`); routes are thin adapters, like
`txns/` and `purposes/` today. Every action uses `verifiedForm()` (same-origin + CSRF).

### 3.4 Approval → purpose, and paid

`approveClaim(ctx, claimId, revision, note, bankChoice)` in one D1 batch with a mutation token:

1. CAS the claim to `approved`, set `org_id`, `taken_*`, `decided_*`, snapshot payout details (from the
   profile, or from the existing snapshot when the approver chose "keep old" after "rekening berubah").
2. `INSERT INTO purposes(org_id,name,kind,notes,created_by_membership_id,claim_id,…)` with `kind='expense'`,
   name `Reimburse: <description>` (truncate to 300), notes from description + note + "dari <name>".
3. `INSERT INTO purpose_responsibles` and `purpose_responsible_history` for the approver.
4. `INSERT INTO documents(org_id,purpose_id,kind='evidence',r2_key,…,uploaded_by_membership_id=<approver>)`
   pointing at the same R2 object as the current receipt (the `documents.r2_key` uniqueness is per table, so
   no copy is needed). Display "diunggah oleh Budi (lewat reimburse)" from the claim, not the membership.
   No allocation exists yet, so the `expense_review_documents_insert` trigger touches nothing.
5. `claim_events`, `purpose_audit`, `audit_events` rows; `claim_outbox` row to the claimant.
6. Optional "Sudah ditransfer" with a file in the same form → also step 7.

`markClaimPaid(ctx, claimId, file)` (step 7; allowed for the claim's approver or an owning-org member with
`DocumentTransactions`): `claim_files(kind='transfer_proof')`, claim `status='paid'`,
`paid_*`, outbox `claim_paid`. Transfer proof stays in `claim_files` so it never touches the review triggers
and the claimant can see it via `/reimburse/files`. Paid is a claim fact only; it never approves the payout
expense by itself.

### 3.5 Duplicate detection (`claims/dupes.ts`)

On submit/resubmit compute SHA-256 of the receipt bytes (Web Crypto). Flags: `sameReceipt` (any other
non-withdrawn claim's live receipt with the same `sha256`, across all claimants) and `sameDetails` (same
claimant, amount and purchase date). Store nothing extra; compute on read with the two indexes. Show to the
claimant before final submit and to reviewers in the pool and queue. Pool reviewers see "Mungkin dobel" with a
link only to claims they may already see (no cross-claimant detail leak: say "struk yang sama pernah diajukan"
without the other claimant's name unless the viewer may see that claim).

### 3.6 Approval through claims in the review engine

In `src/lib/server/expense_reviews.ts` (the service of record; the doc block must be updated):

- `claimCoverage(db, orgId, transactionId)` → `{ covered: boolean; claimIds: number[]; transferFeeMinor: number;
  reason?: … }` applying the ADR 0001 amendment conditions over `allocations`, `purposes.claim_id`, `claims`:
  every allocation on a claim purpose with amount = claim amount, and
  `0 ≤ |bank amount| − Σ allocations ≤ 650000` (`CLAIM_TRANSFER_FEE_MAX_MINOR` in `src/lib/claims.ts`).
  Whether the claim approver also made or is responsible for the transfer is irrelevant (settled: allowed).
- `approveThroughClaimsStatements(ctx, transactionId, token, claimIds)` → statements that insert an
  `expense_review_requests` row with `basis='claims'`, `outcome='approved'`, `decided_at=now`,
  `decided_by_membership_id=NULL`, `note=''`, the `expense_review_claims` links, the same `transactions` /
  `purposes.status` / `purpose_audit` / `transaction_audit` / `audit_events` writes as `decideExpense()`, each
  guarded by `EXISTS(… mutation_token)` and by a re-check of coverage in SQL (allocation sums equal claim
  amounts, claims still approved/paid in this org, no gap, not suppressed).
- `submitDocumentation()` (`txns/submission.ts`) today requires `allocationExact(bankAbs, …)`. It must call
  `claimCoverage()` **before** that check: when covered, the fee shortfall is accepted, readiness checks still
  run, and the claims statements (with `transfer_fee_minor`) replace `openExpenseReviewStatements()`; when not
  covered, exactness applies as today. Allocation forms (`txns/allocations.ts`) keep allowing a partial draft,
  so no change there beyond a hint "sisa Rp x dianggap biaya transfer" when the remainder is within the
  allowance and every allocation is a claim purpose. The expense detail, ledger row and MCP
  `transaction_details` show the fee ("Biaya transfer Rp 6.500" / `review.decision.transferFeeMinor`).
  When not covered it opens a normal round as today and, if any allocation points at a claim purpose, the UI
  explains why ("ada biaya lain di transaksi ini", "jumlahnya beda dengan reimburse").
- `expenseReviews()` projection: `decision.decidedBy` becomes `ReviewIdentity | null` and the decision gains
  `basis: 'reviewer' | 'claims'`, `claimIds: number[]` and `transferFeeMinor`. `review_rules.ts` is unaffected (still `approved`).
- MCP: `approve_expense` / `request_expense_changes` are unchanged; the contract's `review.decision` schema
  gains `basis`, `claimIds`, `transferFeeMinor` and nullable `decidedBy` (list in `docs/mcp.md` under a new heading).

### 3.7 Notifications and digest (`claims/notify.ts`)

- `claim_outbox` rows are created in the same batch as the state change; delivery reuses
  `smtp.ts` / `email_layout.ts` / `notification_mail.ts` building blocks through a new
  `deliverClaimOutbox(env, db, baseUrl)`, called from `scheduleDelivery`-style `waitUntil` after the action and
  from the cron. Emails may carry claim amounts, dates, descriptions and claimant names (settled 2026-12-06);
  payout bank account numbers and thread message text never leave the app in email.
- Submitted → **every** pool reviewer (everyone with `ApproveTransactions` in ≥1 org), **deduplicated per user**
  (one email even if they approve in three orgs) and **capped per user per day** (later claims that day are
  rolled into the next day's single email or the digest; rows marked `skipped_reason='daily_cap'`).
  Users who turned off "Reimburse baru masuk" get nothing (`skipped_reason='opted_out'`). **Pool emails ship
  only after notification preferences (§3.13, WP-J) are live.**
- Decided (approved / changes requested / declined), paid, expired, day-23 change-request reminder, new
  thread message → claimant.
  Resubmitted, new claimant message → the owning org's approvers (org-stage: also logged in `email_log`).
- Weekly digest: `queueDigest()` (`settings.ts`) is per org and only targets members who owe documentation.
  Add a "Reimburse masuk: N menunggu" section for pool reviewers, attached to the digest of **one** org per
  user (lowest org id among their reviewer orgs that has notifications enabled), and add those reviewers as
  targets even when they owe nothing. Owning-org claims awaiting a decision join that org's digest as items.
- My work: claimant's claims (open, changes requested, recently paid) appear on `/work` above the org groups
  and on `/reimburse`; pool count appears for pool reviewers on `/work` and in the shell
  (`cross_org_work.ts` gains a `claims` block; `CrossOrgWorkItem.kind` gains `'claim'`).

### 3.8 Expiry via the existing cron (`claims/expire.ts`)

`runScheduled()` gains a second step, independent of the per-org loop and of `notifications_enabled`:

- expire: `UPDATE claims SET status='expired', closed_at=?, expires_at=NULL … WHERE status IN
  ('waiting','changes_requested') AND expires_at <= ?` (pooled waiting claims after 30 days; changes-requested
  claims 30 days after the change request or the claimant's last thread message, whichever is later;
  a resubmitted claim in its org's queue has `expires_at` NULL and never expires);
- remind: `status='changes_requested' AND reminded_at IS NULL AND expires_at - 7 days <= ?` (day 23) → set
  `reminded_at`, queue `claim_reminder`;
- then `claim_events` and `claim_outbox` rows, then `deliverClaimOutbox()`.
Record its own `scheduled_runs` row with job `claims` (counts in `queued`/`sent`/`failed`); Settings' run list
shows it. Bounded per run (e.g. 200 claims) to stay inside Worker limits. The deploy guard
(`scripts/check-worker-build.mjs`) needs no change.

### 3.9 MCP

New scopes `claims:read` and `claims:write` in `MCP_SCOPES` (`mcp_oauth.ts`) and the contract's scope union.
Tools (all declared in `mcp_contract.ts`, validated in `tests/mcp_contract.test.ts`):

| Tool | Scope | Behaviour |
| --- | --- | --- |
| `list_claims` | `claims:read` | `{ mine: [...], pool: [...], organizations: [{org, claims: [...]}] }`: own claims; pool (redacted projection) if a pool reviewer; owning-org claims for orgs where the user has `ViewTransactions`. Each item: `id`, `status`, `amountMinor`, `purchaseDate`, `description`, `eventNote`, `claimant` (`name`, `avatarUrl`, `emailDomain`, `approvedClaimCount`; plus `email` for owning-org members), `submittedAt`, `expiresAt`, `possibleDuplicate`, `org` (null in pool). |
| `claim_details` | `claims:read` | One claim, authorized as on `/reimburse/[id]`; `payout` (bank, holder, masked account number `•••• 7890`, matching `docs/mcp.md` masking) only for the owning org with `ApproveTransactions`; thread messages; `purposeId`. |
| `submit_claim` | `claims:write` | Receipt as base64 (≤5 MB decoded), amount, date, description, note; payout from the profile only. |
| `comment_on_claim` | `claims:write` | Adds a `claim_messages` row with `actor_type='AI'`. |

No approve / decline / request-changes / record-payout / link tools (settled). Open problems:

- **Turnstile cannot run in MCP.** `submit_claim` relies on the OAuth grant (explicit consent) plus the same
  10-open-claims cap and a per-grant rate limit. Accept or drop `submit_claim` (§8).
- **Claimant-only users cannot connect** (`mcp_grants.org_id NOT NULL`, `issueCode()` needs a `TxnCtx`).
  Phase 1 ships the claim tools for users who have a membership; claimant-only MCP needs an expand-and-contract
  change to grants (new `mcp_user_grants` table or a rebuilt table) and is deferred (§8).
- `mcp.ts` must not reject a call because `accessibleOrgs()` is empty when the tool is a claims tool.
- `list_organizations` and its description stay as is; claims tools document the pool in their descriptions.

### 3.10 Turnstile

Use the `turnstile-spin` approach: widget on `/reimburse/baru` and the revise form only; server-side
`siteverify` in `claims/turnstile.ts` with the token, `remoteip` from `CF-Connecting-IP`, and an expected
`action` (`claim_submit`). Config: `TURNSTILE_SITE_KEY` in `wrangler.toml` `[vars]`, `TURNSTILE_SECRET_KEY` as a
dashboard secret, both validated by `env.ts` (`reportConfig`), Cloudflare's always-pass test keys in
`.dev.vars` and the e2e harness. Without the secret in production, claim submission returns 503 with a clear
message rather than skipping verification. CSP: allow `https://challenges.cloudflare.com` for `script-src`
and `frame-src` on those pages only (check `hooks.server.ts` / `svelte.config.js` CSP before wiring).

### 3.11 R2 storage

Same `DOCUMENTS` bucket, prefix `claims/<claim id>/<random token>` (private; never public like org logos).
Validation: `sniffReceiptType()` (PDF/PNG/JPEG/WEBP by magic bytes), 1 byte–5 MB, write object first then the D1 batch; a losing
CAS leaves the object for recovery, like evidence. The approval `documents` row references the same key; never
delete a claim receipt object while a `documents` row points at it.

### 3.12 i18n

Bahasa Indonesia is the default UI language with an English per-user option (`users.language`, `/account`);
the Paraglide foundation is on `main` (ADR 0011, [docs/i18n.md](../i18n.md)). MCP output stays English (ADR 0011). Claims
UI must be written against it from the start: every user-facing string as a message key under a `claim_*`
prefix, Indonesian source copy using the approved word list (CONTEXT.md `_UI_` lines), English as the
secondary locale. Emails pick the recipient's locale. Server error messages shown in forms are message keys
too. The foundation dependency is met; follow docs/i18n.md for catalog layout and key naming.

### 3.13 Notification preferences (prerequisite for pool email)

A per-user, opt-out setting (CONTEXT.md "Notification preference"): every category is on by default; the user
turns categories off on `/account`. It applies across all of the user's organizations and is independent of
the per-transaction suppression and of an org's `notifications_enabled`.

Categories (stable keys; labels are message keys):

| Key | Covers | Outbox kinds |
| --- | --- | --- |
| `claim_pool` | "Reimburse baru masuk" to pool reviewers | `claim_submitted` (to reviewers) |
| `claim_updates` | decisions, payout, reminders, expiry, thread on **my** claims | `claim_decided`, `claim_paid`, `claim_reminder`, `claim_expired`, `claim_message` (to claimant) |
| `claim_queue` | resubmissions and claimant messages for my org's claims | `claim_submitted` / `claim_message` (to org approvers) |
| `digest` | weekly digest | `digest` |
| `mentions` | @-mentions in discussions | `mention` |
| `assignments` | "you are responsible for …" | `assignment` |

Not opt-out-able: invitations (addressed to an email, not a user) and sign-in/security mail.

Data model, in its own additive migration so it can ship before the claims schema
(`migrations/0030_notification_preferences.sql`; take the next free number if it lands first):

```sql
-- Only opt-outs are stored; a missing row means "on".
CREATE TABLE user_notification_optouts (
  user_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL CHECK (category IN ('claim_pool','claim_updates','claim_queue','digest','mentions','assignments')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, category)
);
```

How delivery respects it (`src/lib/server/notification_prefs.ts`: `CATEGORY_OF_KIND`, `optedOut(db, userId,
category)`, and a SQL fragment for joins):

- **Queue time** (cheap, keeps Email history clean): `queueDigest()` skips opted-out members; claim, mention
  and assignment producers skip opted-out recipients when building outbox rows.
- **Delivery time** (authoritative, covers rows queued before the user opted out): `DELIVERABLE_SQL` in
  `notification_mail.ts` and `deliverClaimOutbox()` exclude rows whose recipient (`memberships.user_id` /
  `to_user_id`) has an opt-out for the row's category and mark them `cancelled_at` (+ `skipped_reason` on
  `claim_outbox`), so they are not retried.
- The per-user dedup and daily cap (§3.7) run after the opt-out filter.

UI: a "Notifikasi" section on `/account` with one switch per category (casual copy, e.g. "Kabarin aku kalau
ada reimburse baru masuk"), saved with a form action like `language`. Every email footer links to it.

## 4. Phases

| Phase | Content | Exit criteria |
| --- | --- | --- |
| 0 | This plan + ADRs accepted; resolve §8 questions marked **blocking**. | User sign-off. |
| 1. Data + core services | Migration 0028 (+0029 view); `claims/` services: submit (cap, files, dupes), pool projection, take/decide/decline/withdraw, approve→purpose, pay, thread, expire; `access.ts`; unit tests over SQLite (`tests/helpers/sqlite.ts`). No UI. | `npm run test:fast` green; SQL CAS races covered. |
| 2. Review engine + MCP | `claimCoverage` / approval through claims in `expense_reviews.ts`, `submission.ts` hook, projection + contract shape change, `docs/mcp.md`; MCP claims tools and scopes. | `tests/expense_reviews.test.ts`, `tests/mcp_contract.test.ts`, `tests/mcp_cross_org.test.ts` green. |
| 3. UI | Claimant pages, pool, org queue, purpose integration, profile payout details, Turnstile, `/` + `/orgs` entry points, My work. | `ui` and new `claims` e2e green at 390 and 1440. |
| 1b. Notification preferences (independent; can start now) | Migration 0030, `notification_prefs.ts`, queue- and delivery-time filters for existing kinds, `/account` "Notifikasi" section, email footer link. | Opted-out categories never send; existing digest/mention tests green. **Must be live before Phase 4 enables pool email.** |
| 4. Notifications + cron | `claim_outbox` delivery (respecting opt-outs, dedup, daily cap), digest section, cron expiry + day-23 reminder step + `scheduled_runs` job `claims`, Settings run list. | `notification_mail`, `scheduled_runs`, `notify_rules` tests green; journey covers both expiries and the reminder. |
| 5. Hardening | Security review of pool redaction and file route, Turnstile config check in `env.ts`, deploy docs (`docs/deployment.md`), ADR 0012 → Accepted. | `npm test` green; review findings fixed. |

## 5. Tests

Unit (Vitest, SQLite helper), new files:

- `tests/claims_sql.test.ts`: migration applies on the seeded DB; CHECKs; `claims_purpose` uniqueness; pool and
  claimant indexes used.
- `tests/claims.test.ts`: submit cap (10th ok, 11th rejected), size/type limits, withdraw states, take CAS
  (two reviewers race, one wins), claimant can't take/decide own claim, decline in pool vs in org, resubmit
  returns to the org queue, approval creates purpose + responsible + evidence, "rekening berubah" choice,
  paid via transfer proof, reject-after-approval refused once allocated.
- `tests/claims_access.test.ts`: pool visibility (approver somewhere; `ExplainOwnActions` and invited/removed
  memberships excluded), org-stage visibility, file authorization matrix, pool projection key set.
- `tests/claims_dupes.test.ts`; `tests/claims_expire.test.ts` (pooled 30-day expiry, changes-requested day-23
  reminder and 30-day expiry, clock reset by claimant message, resubmitted claims never expire).
- `tests/notification_prefs.test.ts`: default on; each category's kinds filtered at queue and delivery time;
  rows queued before opting out are cancelled, not retried; dedup and daily cap after the filter.
- Pool projection test also covers avatar, `@domain`, approved count; org-stage projection adds the email.
- Transfer proof permissions: approver yes, `DocumentTransactions` member yes, other members no.
- `tests/expense_reviews.test.ts` (extend): coverage true → claims-basis approved round; fee in the same
  transaction within Rp 6,500 → claims round with `transfer_fee_minor`; Rp 6,500.01 over, or below the claims'
  total, partial payout, non-claim purpose, unapproved claim, purpose fed by two expenses → normal round;
  approver who is also the payout responsible → still a claims round;
  claim approver and member-claimant excluded in the normal round; material edit invalidates a claims round.
- `tests/mcp_contract.test.ts` / `tests/mcp_cross_org.test.ts` (extend): four tools for multi-org, legacy
  single-org and static credentials (static: tools absent); `claim_details` payout only for owner approvers.
- `tests/notification_mail.test.ts`, `tests/scheduled_runs.test.ts`, `tests/env.test.ts` (Turnstile config).

E2E (register in `SUITES` in `scripts/test.mjs`, report with `createSuite` from `e2e/report.mjs`):

- `runtime` (`e2e/run.mjs`): unauthenticated and cross-user access to `/reimburse/*` and `/reimburse/files/*`
  returns 404/redirect; pool HTML never contains email or account number; Turnstile failure rejected.
- `journeys`: new `e2e/journeys/claims.mjs` (from `_template.mjs`): claimant submits → reviewer in org A
  requests changes → claimant resubmits → org A approves → transfer proof → payout imported and allocated →
  submission approves through claims; plus a mismatch payout that needs a normal review; expiry via a
  scheduled-run call.
- New Playwright suite `claims` (`e2e/claims.mjs`): claimant flow on mobile viewport (receipt first, success
  state "+ Tambah struk lain" keeps note and payout), pool actions, org picker, "Mungkin dobel", Indonesian
  copy present, English toggle.
- `ui`: screenshots of the new pages at 390 and 1440 like existing brand/auth states.

## 6. Parallel work packages (disjoint write sets)

Each package owns the listed paths; anything else is read-only for it. Shared types are fixed first (WP-A) so
others can start against them.

| WP | Depends on | Owns (writes) |
| --- | --- | --- |
| **A. Schema + row types** | — | `migrations/0028_reimbursement_claims.sql`, `migrations/0029_claim_review_conflicts.sql`, `src/lib/server/claims/rows.ts`, `src/lib/claims.ts` (status vocabulary, pure rules: open-claim cap, transitions), `tests/claims_sql.test.ts`, `tests/fixtures/seed.sql` (claim fixtures) |
| **B. Claim services** | A | `src/lib/server/claims/{access,submit,pool,decide,pay,thread,files,dupes}.ts`, `tests/claims.test.ts`, `tests/claims_access.test.ts`, `tests/claims_dupes.test.ts` |
| **C. Review engine** | A | `src/lib/server/expense_reviews.ts`, `src/lib/server/txns/submission.ts`, `tests/expense_reviews.test.ts`, `docs/expense-review-rules.md` |
| **D. MCP** | A, B (service signatures), C (decision shape) | `src/lib/server/mcp_contract.ts`, `mcp_read.ts`, `mcp_write.ts`, `mcp.ts`, `mcp_oauth.ts` (scopes), `docs/mcp.md`, `tests/mcp_contract.test.ts`, `tests/mcp_cross_org.test.ts` |
| **J. Notification preferences** | — (start now) | `migrations/0030_notification_preferences.sql`, `src/lib/server/notification_prefs.ts`, `src/lib/server/notification_mail.ts` (delivery filter), `src/lib/server/settings.ts` (`queueDigest` filter), `src/lib/server/account.ts` + `src/routes/account/**` (Notifikasi section), email footer link in `src/lib/server/email_layout.ts`, `tests/notification_prefs.test.ts` |
| **E. Notifications + cron** | A, B, J merged | `src/lib/server/claims/{notify,expire}.ts`, `src/lib/server/scheduled.ts`, `src/lib/server/scheduled_runs.ts`, `src/lib/server/settings.ts` (digest section only), `tests/claims_expire.test.ts`, `tests/notification_mail.test.ts`, `tests/scheduled_runs.test.ts` |
| **F. Claimant UI + Turnstile** | B (i18n foundation already on main) | `src/routes/reimburse/**` except `masuk`, `src/lib/components/claims/**` (claimant components), `src/lib/server/claims/turnstile.ts`, `src/lib/server/env.ts`, `wrangler.toml`, `.dev.vars.example`, payout-details section of `src/routes/account/**` (after J merges), claimant message keys |
| **G. Reviewer UI** | B, F's shared row component (agree the component API up front, or F publishes it first) | `src/routes/reimburse/masuk/**`, `src/routes/org/[slug]/reimburse/**`, `src/routes/org/[slug]/purposes/[id]/**`, reviewer message keys |
| **H. Entry points + My work** | B, E | `src/routes/+page.server.ts`, `src/routes/orgs/**`, `src/routes/work/**`, `src/lib/server/cross_org_work.ts`, `src/lib/server/my_work.ts`, `tests/cross_org_work.test.ts` |
| **I. E2E** | F, G, H | `e2e/claims.mjs`, `e2e/journeys/claims.mjs`, `e2e/run.mjs` (claims block), `e2e/ui.mjs` (new shots), `scripts/test.mjs` (`SUITES`) |

Overlap hot spots to watch: message catalog files (split keys per WP or have one owner merge), `seed.sql`
(only WP-A writes; others request fixtures), `settings.ts` (WP-E touches only `queueDigest`/`digestTargets`).
Order: **J and A start in parallel** (J touches no claim code). Then **B and C** in parallel after A. Then
**D** (needs C's decision shape), **E** (needs B and J merged), **F** → **G**, **H**. **I** last. `settings.ts`,
`notification_mail.ts` and `routes/account/**` are touched by J first and by E/F afterwards, never concurrently.

## 7. Risks and contradictions found

1. **Same person approves the claim and pays it (accepted).** The claim approver becomes responsible for the
   claim purpose, so ADR 0002 excludes them from a normal payout review, yet approval through claims rests on
   their decision, and they may also be the one who transferred the money. The user settled this as allowed;
   the ADR 0001 amendment records it. The audit trail (claim events, `expense_review_claims`) is the control.
2. **Fee allowance relaxes submission exactness.** `allocationExact()` is the gate today; the claims path must
   bypass it only when coverage holds, or a normal expense could slip through with an unallocated remainder.
   Test the boundary (Rp 6,500 vs Rp 6,500.01) and a mixed claim/non-claim payout.
3. **Shape change in MCP and the projection.** `decision.decidedBy` becomes nullable; clients that assume a
   decider break. We are the only client (docs/mcp.md), so a plain rename note is enough.
4. **Pool-stage email has no `email_log` home**; org Email history won't show "new claim" or pool-decline
   emails. `claim_outbox` keeps sent/failed/skipped state; a platform-admin view can come later.
5. **Spam amplification.** Each claim emails every approver in every org. Opt-out (WP-J), per-user dedup and
   the daily cap are all required before pool email goes live; the 10-open-claims cap and Turnstile bound the
   input.
6. **Cross-org exposure of claimant identity.** Avatar, email domain and approved-claim count are visible to
   every pool reviewer (accepted to tell same-name claimants apart). Avatars are Google-hosted URLs from
   `users.picture`, hotlinked.
7. **ADR 0009 exception** (claimant sees owning org name) is new; ADR 0012 §6 records it.
8. **Receipt shared between `claim_files` and `documents`.** Deleting either row's object breaks the other.
   Nothing deletes evidence objects today (superseded rows are kept); keep it that way for claim keys.
9. **WEBP evidence.** A receipt copied to purpose evidence may be WEBP, which other evidence uploads still
   reject; previews, the document route and any export path must handle it.
10. **Reject after approval** leaves a purpose behind; suppressing it is the least surprising option but adds a
    path that touches `purposes.suppressed` outside the existing suppression service.
11. **`/` redirect** sends no-org users to `/orgs`; changing that to `/reimburse` affects first-time members
    awaiting an invitation. Prefer a prominent card on `/orgs` over changing the redirect.

## 8. Open questions

Settled on 2026-12-06 (folded in above): the same person may approve a claim and pay it; withdrawn is
"Dibatalkan"; transfer fee allowance Rp 6,500; pool email to all approvers behind opt-out preferences, dedup
and daily cap; pool shows avatar, email domain and approved-claim count; transfer proof by the approver or a
`DocumentTransactions` member; "Perlu revisi" expires after 30 days with a day-23 reminder; owning org sees
the email; receipts PDF/PNG/JPEG/WEBP ≤5 MB.

Still open:

- Keep `submit_claim` in MCP without Turnstile? Ship claimant-only MCP grants later or never?
- Pool section in the digest: one org's digest per user (proposed) or a separate user-level weekly email?
- Daily cap value for pool email (proposed: 1 email per reviewer per day, listing that day's new claims).
- Should the fee allowance be configurable per organization, or is a fixed Rp 6,500 enough?

## 9. As built: package B (claim services)

`src/lib/server/claims/` (tests: `claims.test.ts`, `claims_access.test.ts`, `claims_dupes.test.ts`,
`claims_expire.test.ts`). Deviations from §3, each deliberate:

- **No SvelteKit event or `TenantContext`.** Services take `ClaimsEnv` (`db`, `documents` bucket, injectable
  clock) and `ClaimActor` (`userId`, optional `actorType: 'AI'` + `clientId` for MCP). Authorization reads
  memberships and roles itself, through the same `expense_review_candidates` view the write statements use
  (not `userTenantContexts()`), so it runs under SQLite in tests and in MCP without a request. Failures throw
  `ClaimError` (`code`, `status`); routes map `code` to a Paraglide key.
- **First-submission receipt key is `claims/new/<token>`** (the claim id does not exist before the INSERT, and
  the object is written first so the D1 write is one batch). Later objects (revision receipt, transfer proof)
  use `claims/<claim id>/<token>`.
- **Payout details are required on the profile at submit** and snapshotted at approval from the profile.
  There is no `bankChoice` on approve: a waiting claim never has a snapshot. "Rekening berubah" is
  `refreshPayoutSnapshot` (approver, while `approved`, before payment); keeping the old one is doing nothing.
- **Approve with a transfer proof** ("Sudah ditransfer") makes the claim `paid` in the same batch and queues
  only `claim_paid` (not also `claim_decided`).
- **The thread opens when an organization owns the claim** (a pooled claim has no counterpart) and closes on
  declined, expired and withdrawn. A claimant message on a change request restarts the 30 days and re-arms the
  day-23 reminder; an organization member's message does not.
- **A claimant is never an approver or payer of their own claim**, including as a member of the owning
  organization: enforced in `claimCapabilities` and in the `claimant_user_id <>` guard of every write.
- **Reject after approval clears `claims.purpose_id`** (the 0028 CHECK allows it only on approved/paid); the
  purpose keeps `purposes.claim_id`, is suppressed with the reason, and the event details record its id.
- **Outbox rows are queued, not filtered**: pool mail goes to every pool reviewer once (claimant excluded),
  org mail to the owning organization's approvers. Opt-outs, the daily cap and sending are package E's
  delivery. `expiry.ts` has `expireDueClaims`, `queueDueReminders` and `runClaimExpiry` (events + outbox only)
  for E to call from `runScheduled()`; the date math is pure in `src/lib/claims.ts`.
- Pool listing and the org queue throw `forbidden` for non-viewers; single-claim lookups return null/`not_found`
  (uniform 404). Boundary mapping (`claimRecord`, `claimFileRecord`, `claimMessageRecord`, `claimEventRecord`,
  `poolClaim`) is in `records.ts` and `pool.ts`; `PoolClaim`'s key set is pinned by a test.

## 10. As built: package D (MCP claim tools)

`src/lib/server/mcp_claims.ts` (adapter), contract entries in `mcp_contract.ts`, tests in `tests/mcp_contract.test.ts`
(multi-organization, legacy, static; plus scope, size-limit and limitation tests). Documented in [docs/mcp.md](../mcp.md#reimbursement-claims).
Deviations from §3.9, each deliberate:

- **Payout visibility is the owning organization's approvers**, as §3.9 says, not every `ViewTransactions` member
  (the web page shows members more). The claimant sees their own. Account numbers are `accountNumberMasked`
  (`•••• 7890`), never full.
- **`list_claims` filters:** `status` and `limit` only; `mine` and `organizations` are filtered, the pool is always
  waiting. Pool items are the web `PoolClaim` verbatim (including `revision`, `isOwn`, `ignored`).
- **`claim_details` events carry no `details`** (free-form JSON per action); a claimant sees other actors' names
  as null, like the web page. A claimant's `claim` never carries the owning organization's id or the purpose.
- **Claim tools take no `org` argument** (`orgParam: false` in the contract) and are **user-wide only**
  (`userWide: true`): a legacy org-bound grant or static credential never sees them (ADR 0005).
- **Scopes requested by default:** the 401 challenge asks for all nine scopes (five finance + `claims:read`, `claims:write` + `projects:read`, `projects:write`); `scopes_supported` lists all nine. Existing grants keep their consented scopes until reconnect.
- **No per-grant rate limit** on `submit_claim` (§3.9 floated one): consent plus the 10-open-claims cap only.
- **Request size:** `/mcp` accepts up to ~7 MB bodies for connections with `claims:write` (base64 receipt);
  everyone else keeps 16 KB. Receipts are decoded and validated with the claim file helpers (`validateClaimUpload`).
- **`comment_on_claim` audit:** the message row records `actor_type='AI'`; an `audit_events` row
  (`ai.mcp.claim_comment`) is added after the post by the adapter (the thread service writes none), best-effort.
- **Reads fail closed on attribution** like the finance reads: one `ai.mcp.read` audit row per call (`org_id` NULL for
  own and pool data, plus one per organization listed).
- Known limitation unchanged: claimant-only users cannot connect (§3.9, ADR 0012).

## 11. As built: package F (claimant UI + Turnstile)

Routes: `/reimburse` (Reimburse kamu), `/reimburse/baru` (submit; `cek` is the JSON "Mungkin dobel" preview),
`/reimburse/[id]` (claimant view), `/reimburse/files/[fileId]` (private file stream via `authorizeClaimFile`).
Form adapters in `src/lib/server/claims/claimant.ts`, Turnstile in `claims/turnstile.ts`, pure helpers in
`src/lib/claim_form.ts`, components in `src/lib/components/claims/` (`ClaimRow` and `ClaimStatusChip` are meant
for G's lists). e2e: `claims` suite (`e2e/claims.mjs`). Deviations, each deliberate:

- **`/reimburse/[id]` is claimant-only for now**: owning-organization members and pool reviewers get the same 404
  as a missing claim until package G adds their view to this page.
- **Payout details are saved to the profile with the submission** (first claim, or after "Ubah"), after Turnstile
  passes; `/account` also has a "Rekening buat transfer" section. There is no separate "simpan ke profil" choice.
- **Amounts accept Indonesian grouping** (`50.000`, `1.250.000,50`) as well as plain digits (`parseClaimAmount`),
  unlike `parseRupiah`, which reads `.` as a decimal point.
- **Turnstile test keys answer locally**: `verifyTurnstile` treats Cloudflare's documented always-pass / always-fail
  test secrets as siteverify documents them, without a network call; e2e stubs the widget script like Google sign-in.
  Missing keys on a deployment → submission 503; `env.ts` reports them (and test keys) but they do not block the
  scheduled digest (`blocksScheduled`, only `REQUIRED_VARS` do).
- **The "Mungkin dobel" preview hashes the receipt in the browser** (Web Crypto) and sends only the SHA-256 with
  amount and date to `/reimburse/baru/cek`; the file itself goes up only with the submission.
- No entry on `/` or `/orgs` (package H): the account menu has "Ajukan reimburse" and "Reimburse kamu" for everyone
  signed in. The app has no dark theme, so there are no dark screenshots.

## 12. As built: package H (entry points and My work)

Shell: the root `+layout.server.ts` reads the signed session cookie (no redirect) and returns `claimNav`
(`claims/nav.ts`: `reviewer`, `poolCount` from `poolClaimCount`, so ignored and own claims are not counted);
it re-runs on each navigation. The account shell's top bar (`Topbar` with no organization) now has a nav:
brand, **Reimburse** (→ `/reimburse`) for everyone, **Reimburse masuk** (→ `/reimburse/masuk`) with a badge for
pool reviewers; the brand stays visible on phones (the organization shell hides it there). The organization
sidebar gets a "Reimburse" section with the same two entries. Deviations, each deliberate:

- **No redirect change.** `/` still sends a user with no organization to `/orgs` (risk 11); `/orgs` becomes the
  claimant home when the viewer has no joined organization ("Halo, <first name>", *Ajukan reimburse*, their
  open-claims summary, the three latest claims). Pending invitations and (platform admins) organization
  creation still show below. Members see `/orgs` and their home exactly as before.
- **My work** (`/work`): `claimWork()` in `cross_org_work.ts` adds a "Reimburse" panel with the viewer's own
  *Perlu revisi* claims and, for reviewers, one *Menunggu* row linking to the pool. `crossOrgWork` and the
  per-organization counts are untouched (claims belong to a person, not an organization); only `/work`'s
  `total` adds the claim count. The page's older English strings stay English (not converted).
- The account menu keeps its two claimant entries; the pool entry lives in the nav, not the menu.
- e2e: `entry` suite (`e2e/entry.mjs`, seeds `e2e/fixtures/claims.sql`), screenshots in `test-results/entry/`.

## 13. As built: package G (reviewer UI)

Routes: `/reimburse/masuk` (Reimburse masuk: pool cards, `?dilewati=1` for skipped claims), `/org/[slug]/reimburse`
(the organization's queue, tabs by status, claimant's full email), `/reimburse/[id]` extended with the owner and
pool-reviewer views (`OwnerView.svelte`, `PoolView.svelte`; F's page is now `ClaimantView.svelte`), and a claim panel on
`/org/[slug]/purposes/[id]` for purposes created from a claim. Form adapters in `src/lib/server/claims/reviewer.ts`;
components `ClaimDecisionForm`, `PoolClaimCard`, `PurposeClaimPanel` in `src/lib/components/claims/`. e2e: the `claims`
suite. Deviations, each deliberate:

- **Every decision posts to `/reimburse/[id]`** (`?/approve`, `?/changes`, `?/decline`, `?/reject`, `?/pay`,
  `?/refreshPayout`, `?/ignore`, `?/unignore`), from the pool's dialog as well; the pool page has no actions of its
  own. Without JavaScript the pool's buttons are links to the claim page (`?aksi=setujui|revisi|tolak`), whose inline
  forms work as plain POSTs; Lewati redirects back to the pool.
- **The adapter checks the cheap things first** (organization picked, proof attached when "Sudah ditransfer" is
  ticked) with two form-only codes, `org_required` and `proof_required`, mapped like every `ClaimErrorCode`.
- **`/reimburse/masuk` answers 404** to users who cannot see the pool, like any page that is not theirs.
- **The queue page sets `active="reimburse"` on OrgShell** but adds no navigation item: the shell entry and the pool
  badge are package H's.
- The pool and owner views use the account shell (no organization chrome), like F's pages; the queue and purpose
  pages are organization pages.
- e2e screenshots scroll to the top before a full-page capture: Playwright paints the sticky top bar and the
  off-screen "Skip to content" link at the current scroll offset, which made F's `submit-filled-390.png` look broken.
  The layout itself is fine (asserted at 390 while scrolled).

## 14. As built: package E (notifications and cron)

Templates in `src/lib/server/claims/templates.ts` (built on `email_layout.ts`, Paraglide `email_claim_*` keys in
casual Indonesian default + per-user English); delivery and digest helpers in `src/lib/server/claims/notify.ts`;
cron wired in `src/lib/server/scheduled.ts` (`CLAIMS_JOB = 'claims'` in `scheduled_runs.ts`, surfaced on Settings →
Notifications via `digest_status.ts`); `scheduleClaimDelivery` wired into `claimant.ts`, `reviewer.ts` and
`mcp_claims.ts`. Tests: `tests/claims_notify.test.ts` and `tests/scheduled_runs.test.ts`.

- **Opt-outs, staleness, dedup and daily cap:** `deliverClaimOutbox` checks `user_notification_optouts` per
  `(kind, audience)` via `claimCategory` (`skipped_reason = 'opted_out'`), cancels stale rows (`'stale'`, e.g. a
  pooled claim already taken before delivery ran), deduplicates per `(user, claim)`, and enforces a 24-hour cap of
  20 immediate pool emails per reviewer (`CLAIM_POOL_DAILY_CAP`, `skipped_reason = 'daily_cap'`).
- **Logging:** org-stage claim emails (`org_id IS NOT NULL`) also write to `email_log` for Email history; pool-stage
  emails stay on `claim_outbox`. Amounts, dates and descriptions appear in email; bank account numbers, claimant
  emails in pool mail, and thread message bodies never leave the app.
- **Weekly digest:** reviewers get a "Reimburse yang nunggu dicek" section **first** in the digest — the pool count
  attaches only to the reviewer's lowest-id `notifications_enabled = 1` organization (never duplicated across orgs),
  and owning-org waiting claims join that org's digest. Reviewers who owe zero transactions still receive a
  claims-only digest unless opted out of `digest`.
- **Cron independence:** `runClaimsScheduled` runs expiry and day-23 reminders on every daily cron pass regardless
  of any organization's `notifications_enabled` or `EMAIL_DELIVERY_ENABLED`, and records its own `scheduled_runs`
  row (`job = 'claims'`).

## 15. As built: package I (end-to-end tests)

- **`runtime` (`e2e/run.mjs`):** unauthenticated redirects for `/reimburse*`, non-reviewer 404 on `/reimburse/masuk`,
  cross-user 404 on claim detail and receipt files, non-member 403 on `/org/[slug]/reimburse` without naming the
  organization, pool HTML redaction (no full email or account number), org sidebar queue link, and Turnstile failure
  rejection.
- **`journeys` (`e2e/journeys/claims.mjs`, registered in `e2e/journeys/runner.mjs`):** full HTTP journey from
  claimant submission behind Turnstile → pool redaction → Minta revisi → claimant thread + resubmit → org queue +
  approve (creates purpose) + transfer proof → imported bank payout with Rp 6,500 transfer fee auto-approved through
  reimbursement claims → mixed claim/non-claim payout requiring normal review.
- **`claims` (`e2e/claims.mjs`) & `ui` (`e2e/ui.mjs`):** added English locale toggle check on `/reimburse`, and fixed
  the racy second `Save notifications` wait on `/account` plus the `Batalkan reimburse` withdraw wait.
