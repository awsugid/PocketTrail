# Plan: reimbursement claims

Status: proposed (2026-12-06). Decisions: [ADR 0012](../adr/0012-cross-org-claim-pool.md) (cross-org claim pool),
[ADR 0001 amendment](../adr/0001-whole-expense-approval.md#amendment-2026-12-06-approved-reimbursement-claims)
(approval through claims). Terms: [CONTEXT.md](../../CONTEXT.md) (Claimant, Reimbursement claim, Claim status,
Claim pool, Possible duplicate). Code and docs say "reimbursement claim" / `claim`; the UI says "reimburse".

This plan is grounded in the code at `458050e` (branch `redesign/ui-ux`). File references are to that tree.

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
| `sniffDocType()` (`purposes/evidence.ts`) | PDF, PNG, JPEG only, 10 MB elsewhere | Reuse with a 5 MB limit. Phone cameras: iOS Safari transcodes HEIC to JPEG for `<input accept="image/*">`; WEBP/HEIC are not accepted (decide in §8). |
| `runScheduled()` (`scheduled.ts`) | loops only orgs with `notifications_enabled = 1`; one `scheduled_runs` row per run, job `DIGEST_JOB` | Expiry must run regardless of org notification settings: a second job step with its own `scheduled_runs` row (job `claims`). |
| `/` (`routes/+page.server.ts`) | users with no org go to `/orgs` | Claimant landing needs a home: `/reimburse`. `/orgs` gains an "Ajukan reimburse" entry. |

## 3. Design

### 3.1 Data model (one additive migration, `migrations/0027_reimbursement_claims.sql`)

All new tables and nullable/defaulted columns; the deployed Worker ignores them (ADR 0007). Epoch ms in rows,
`*_minor` money, converted at the boundary with `isoAt()`.

```sql
-- Payout details on the profile (prefill; snapshotted on the claim at approval).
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
  expires_at INTEGER,                       -- submitted_at + 30 days while pooled; NULL once taken
  closed_at INTEGER,                        -- declined / expired / withdrawn
  revision INTEGER NOT NULL DEFAULT 1,
  mutation_token TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (org_id IS NOT NULL OR status IN ('waiting','declined','expired','withdrawn')),
  CHECK (purpose_id IS NULL OR status IN ('approved','paid'))
);
CREATE INDEX claims_pool ON claims(submitted_at) WHERE org_id IS NULL AND status = 'waiting';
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
  kind TEXT NOT NULL,                     -- claim_submitted|claim_decided|claim_paid|claim_expired|claim_message
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  to_user_id TEXT NOT NULL REFERENCES users(id),
  org_id INTEGER REFERENCES organizations(id),
  created_at INTEGER NOT NULL, sent_at INTEGER, cancelled_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT
);
CREATE INDEX claim_outbox_due ON claim_outbox(created_at) WHERE sent_at IS NULL AND cancelled_at IS NULL;

-- Purpose born from a claim (one-to-one); drives approval through claims.
ALTER TABLE purposes ADD COLUMN claim_id INTEGER REFERENCES claims(id);
CREATE UNIQUE INDEX purposes_claim ON purposes(claim_id) WHERE claim_id IS NOT NULL;

-- Approval through claims (ADR 0001 amendment).
ALTER TABLE expense_review_requests ADD COLUMN basis TEXT NOT NULL DEFAULT 'reviewer'
  CHECK (basis IN ('reviewer','claims'));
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
  migration: put it in its own file `0028_claim_review_conflicts.sql` so a review can see it in isolation, and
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
  bank snapshot need `ViewTransactions`; deciding needs `ApproveTransactions`; transfer proof needs
  `DocumentTransactions` or `ApproveTransactions` (decide in §8).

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

Pool projection is a single function, `poolClaim(row)`, returning only: id, claimant name, amount, purchase
date, description, note, receipt file URL, duplicate flags, submitted/expires instants. A unit test asserts the
key set (no email, no payout fields), and the runtime e2e asserts the HTML of `/reimburse/masuk` never contains
the seeded email or account number.

### 3.3 Routes and pages

Top-level, org-free paths (ADR 0009: no org named before ownership). Indonesian slugs are fine because they are
the UI language; code names stay English.

| Route | Who | What |
| --- | --- | --- |
| `/reimburse` | any signed-in user | "Reimburse kamu": list of own claims with status chips, "Ajukan reimburse" button. Landing for users with no org (link from `/orgs` and from the `/` redirect when the user has no org). |
| `/reimburse/baru` | any signed-in user | Claim form: receipt first (`<input type="file" accept="image/*,application/pdf" capture="environment">` on mobile), then amount / date / description / "Buat acara apa?" (prefilled from last claim), then payout details (prefilled; "simpan ke profil" on first entry), Turnstile widget, submit. Success state with "+ Tambah struk lain" that keeps note and payout details. Duplicate warning shown after upload/submit ("Mungkin dobel"), non-blocking. |
| `/reimburse/[id]` | claimant; owning org members | Claim detail: status, receipt, decision note, thread, revise form when "Perlu revisi" (replace receipt, edit fields, Turnstile), withdraw. Org members additionally see bank snapshot, "rekening berubah" (live profile differs from snapshot: show both, approver picks which to snapshot), transfer-proof upload, link to the purpose. |
| `/reimburse/masuk` | pool reviewers | "Reimburse masuk": pooled claims (minus those the viewer ignored), each with Setujui · Minta revisi · Tolak · Lewati; Setujui / Minta revisi open an org picker limited to `poolReviewerOrgs`. Own claims shown read-only ("ini punya kamu"). |
| `/reimburse/files/[fileId]` | claimant; owning org members; pool reviewers for receipts of pooled claims | Streams a `claim_files` object from R2 with `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` for images/PDF, `private, no-store`. Authorization per file, uniform 404. |
| `/org/[slug]/reimburse` | org members with `ViewTransactions` | The org's claim queue (resubmitted, approved-unpaid, paid) with the same row component. |
| `/org/[slug]/purposes/[id]` (existing) | as today | Shows "Dari reimburse #123 (Budi)" when `purposes.claim_id` is set, a link to the claim, the paid state, and the transfer-proof action. |
| Profile (new section on the existing account menu page or `/reimburse/rekening`) | the user | Edit payout details. |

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

`markClaimPaid(ctx, claimId, file)` (step 7): `claim_files(kind='transfer_proof')`, claim `status='paid'`,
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

- `claimCoverage(db, orgId, transactionId)` → `{ covered: boolean; claimIds: number[]; reason?: … }` applying the
  ADR 0001 amendment conditions over `allocations`, `purposes.claim_id`, `claims`.
- `approveThroughClaimsStatements(ctx, transactionId, token, claimIds)` → statements that insert an
  `expense_review_requests` row with `basis='claims'`, `outcome='approved'`, `decided_at=now`,
  `decided_by_membership_id=NULL`, `note=''`, the `expense_review_claims` links, the same `transactions` /
  `purposes.status` / `purpose_audit` / `transaction_audit` / `audit_events` writes as `decideExpense()`, each
  guarded by `EXISTS(… mutation_token)` and by a re-check of coverage in SQL (allocation sums equal claim
  amounts, claims still approved/paid in this org, no gap, not suppressed).
- `submitDocumentation()` (`txns/submission.ts`) calls `claimCoverage()` after its existing exactness and
  readiness checks; when covered it appends the claims statements instead of `openExpenseReviewStatements()`.
  When not covered it opens a normal round as today and, if any allocation points at a claim purpose, the UI
  explains why ("ada biaya lain di transaksi ini", "jumlahnya beda dengan reimburse").
- `expenseReviews()` projection: `decision.decidedBy` becomes `ReviewIdentity | null` and the decision gains
  `basis: 'reviewer' | 'claims'` and `claimIds: number[]`. `review_rules.ts` is unaffected (still `approved`).
- MCP: `approve_expense` / `request_expense_changes` are unchanged; the contract's `review.decision` schema
  gains `basis`, `claimIds` and nullable `decidedBy` (list in `docs/mcp.md` under a new heading).

### 3.7 Notifications and digest (`claims/notify.ts`)

- `claim_outbox` rows are created in the same batch as the state change; delivery reuses
  `smtp.ts` / `email_layout.ts` / `notification_mail.ts` building blocks through a new
  `deliverClaimOutbox(env, db, baseUrl)`, called from `scheduleDelivery`-style `waitUntil` after the action and
  from the cron. Bodies are link-only like existing notifications (no amounts or bank details in email).
- Submitted → every pool reviewer, **deduplicated per user** (one email even if they approve in three orgs);
  throttle to at most one "ada reimburse baru" email per reviewer per day to avoid a spam amplifier (§8).
- Decided (approved / changes requested / declined), paid, expired, new thread message → claimant.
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
`UPDATE claims SET status='expired', closed_at=?, expires_at=NULL … WHERE org_id IS NULL AND status='waiting'
AND expires_at <= ?` returning ids, then `claim_events` and `claim_outbox` rows, then `deliverClaimOutbox()`.
Record its own `scheduled_runs` row with job `claims` (counts in `queued`/`sent`/`failed`); Settings' run list
shows it. Bounded per run (e.g. 200 claims) to stay inside Worker limits. The deploy guard
(`scripts/check-worker-build.mjs`) needs no change.

### 3.9 MCP

New scopes `claims:read` and `claims:write` in `MCP_SCOPES` (`mcp_oauth.ts`) and the contract's scope union.
Tools (all declared in `mcp_contract.ts`, validated in `tests/mcp_contract.test.ts`):

| Tool | Scope | Behaviour |
| --- | --- | --- |
| `list_claims` | `claims:read` | `{ mine: [...], pool: [...], organizations: [{org, claims: [...]}] }`: own claims; pool (redacted projection) if a pool reviewer; owning-org claims for orgs where the user has `ViewTransactions`. Each item: `id`, `status`, `amountMinor`, `purchaseDate`, `description`, `eventNote`, `claimantName`, `submittedAt`, `expiresAt`, `possibleDuplicate`, `org` (null in pool). |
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
Validation: `sniffDocType()` reused (PDF/PNG/JPEG), 1 byte–5 MB, write object first then the D1 batch; a losing
CAS leaves the object for recovery, like evidence. The approval `documents` row references the same key; never
delete a claim receipt object while a `documents` row points at it.

### 3.12 i18n

Bahasa Indonesia becomes the default UI language with an English per-user option; the Paraglide foundation is
being built on `t3/add-paraglide-locale-foundation` (docs/i18n.md and ADR 0011 come from that branch). Claims
UI must be written against it from the start: every user-facing string as a message key under a `claim_*`
prefix, Indonesian source copy using the approved word list (CONTEXT.md `_UI_` lines), English as the
secondary locale. Emails pick the recipient's locale. Server error messages shown in forms are message keys
too. **Dependency:** Phase 3 UI packages start only after the foundation merges to `redesign/ui-ux` (or rebase
onto it); Phases 1–2 do not depend on it.

## 4. Phases

| Phase | Content | Exit criteria |
| --- | --- | --- |
| 0 | This plan + ADRs accepted; resolve §8 questions marked **blocking**. | User sign-off. |
| 1. Data + core services | Migration 0027 (+0028 view); `claims/` services: submit (cap, files, dupes), pool projection, take/decide/decline/withdraw, approve→purpose, pay, thread, expire; `access.ts`; unit tests over SQLite (`tests/helpers/sqlite.ts`). No UI. | `npm run test:fast` green; SQL CAS races covered. |
| 2. Review engine + MCP | `claimCoverage` / approval through claims in `expense_reviews.ts`, `submission.ts` hook, projection + contract shape change, `docs/mcp.md`; MCP claims tools and scopes. | `tests/expense_reviews.test.ts`, `tests/mcp_contract.test.ts`, `tests/mcp_cross_org.test.ts` green. |
| 3. UI (after i18n foundation) | Claimant pages, pool, org queue, purpose integration, profile payout details, Turnstile, `/` + `/orgs` entry points, My work. | `ui` and new `claims` e2e green at 390 and 1440. |
| 4. Notifications + cron | `claim_outbox` delivery, digest section, cron expiry step + `scheduled_runs` job `claims`, Settings run list. | `notification_mail`, `scheduled_runs`, `notify_rules` tests green; journey covers expiry. |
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
- `tests/claims_dupes.test.ts`, `tests/claims_expire.test.ts`.
- `tests/expense_reviews.test.ts` (extend): coverage true → claims-basis approved round; fee in the same
  transaction, partial payout, non-claim purpose, unapproved claim, purpose fed by two expenses → normal round;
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
| **A. Schema + row types** | — | `migrations/0027_reimbursement_claims.sql`, `migrations/0028_claim_review_conflicts.sql`, `src/lib/server/claims/rows.ts`, `src/lib/claims.ts` (status vocabulary, pure rules: open-claim cap, transitions), `tests/claims_sql.test.ts`, `tests/fixtures/seed.sql` (claim fixtures) |
| **B. Claim services** | A | `src/lib/server/claims/{access,submit,pool,decide,pay,thread,files,dupes}.ts`, `tests/claims.test.ts`, `tests/claims_access.test.ts`, `tests/claims_dupes.test.ts` |
| **C. Review engine** | A | `src/lib/server/expense_reviews.ts`, `src/lib/server/txns/submission.ts`, `tests/expense_reviews.test.ts`, `docs/expense-review-rules.md` |
| **D. MCP** | A, B (service signatures), C (decision shape) | `src/lib/server/mcp_contract.ts`, `mcp_read.ts`, `mcp_write.ts`, `mcp.ts`, `mcp_oauth.ts` (scopes), `docs/mcp.md`, `tests/mcp_contract.test.ts`, `tests/mcp_cross_org.test.ts` |
| **E. Notifications + cron** | A, B | `src/lib/server/claims/{notify,expire}.ts`, `src/lib/server/scheduled.ts`, `src/lib/server/scheduled_runs.ts`, `src/lib/server/settings.ts` (digest section only), `tests/claims_expire.test.ts`, `tests/notification_mail.test.ts`, `tests/scheduled_runs.test.ts` |
| **F. Claimant UI + Turnstile** | B, i18n foundation | `src/routes/reimburse/**` except `masuk`, `src/lib/components/claims/**` (claimant components), `src/lib/server/claims/turnstile.ts`, `src/lib/server/env.ts`, `wrangler.toml`, `.dev.vars.example`, claimant message keys |
| **G. Reviewer UI** | B, F's shared row component (agree the component API up front, or F publishes it first) | `src/routes/reimburse/masuk/**`, `src/routes/org/[slug]/reimburse/**`, `src/routes/org/[slug]/purposes/[id]/**`, reviewer message keys |
| **H. Entry points + My work** | B, E | `src/routes/+page.server.ts`, `src/routes/orgs/**`, `src/routes/work/**`, `src/lib/server/cross_org_work.ts`, `src/lib/server/my_work.ts`, `tests/cross_org_work.test.ts` |
| **I. E2E** | F, G, H | `e2e/claims.mjs`, `e2e/journeys/claims.mjs`, `e2e/run.mjs` (claims block), `e2e/ui.mjs` (new shots), `scripts/test.mjs` (`SUITES`) |

Overlap hot spots to watch: message catalog files (split keys per WP or have one owner merge), `seed.sql`
(only WP-A writes; others request fixtures), `settings.ts` (WP-E touches only `queueDigest`/`digestTargets`).
C and B can run in parallel after A. D waits on C's decision shape.

## 7. Risks and contradictions found

1. **ADR 0002 vs approval through claims.** The claim approver becomes responsible for the claim purpose and is
   therefore excluded from reviewing the payout, yet the payout is approved on the strength of their claim
   decision. This is intended and recorded in the ADR 0001 amendment, but it means one person can approve a
   claim and (as pocket owner or mapped actor) make the transfer, with nobody else deciding. Consider
   requiring that a claims-basis approval is refused when the payout's responsible member is also one of the
   relied-on claim approvers (falls back to normal review). **Open question.**
2. **Transfer fees.** If Jago books a transfer fee inside the payout transaction, amounts never match and every
   payout falls back to normal review. Check real statements; if fees are separate lines, fine.
3. **Shape change in MCP and the projection.** `decision.decidedBy` becomes nullable; clients that assume a
   decider break. We are the only client (docs/mcp.md), so a plain rename note is enough.
4. **Pool-stage email has no `email_log` home**; org Email history won't show "new claim" or pool-decline
   emails. Acceptable, or add a platform-admin view of `claim_outbox`.
5. **Spam amplification.** One claimant can trigger one email to every approver across all orgs per claim.
   Dedup per user and daily throttle (§3.7) are required, not optional.
6. **Name-only display** across orgs plus a public sign-up surface invites impersonation ("Budi" twice).
   Reviewers have the receipt and thread; owning org sees the email only if we decide so (§8).
7. **ADR 0009 exception** (claimant sees owning org name) is new; ADR 0012 §6 records it.
8. **Receipt shared between `claim_files` and `documents`.** Deleting either row's object breaks the other.
   Nothing deletes evidence objects today (superseded rows are kept); keep it that way for claim keys.
9. **Reject after approval** leaves a purpose behind; suppressing it is the least surprising option but adds a
   path that touches `purposes.suppressed` outside the existing suppression service.
10. **`/` redirect** sends no-org users to `/orgs`; changing that to `/reimburse` affects first-time members
    awaiting an invitation. Prefer a prominent card on `/orgs` over changing the redirect.

## 8. Open questions

- **Blocking:** for risk 1, refuse claims-basis approval when the payout responsible is a relied-on claim approver?
- **Blocking:** withdrawn UI word: proposed "Dibatalkan" (not in the approved list).
- Who may attach transfer proof: `ApproveTransactions` only, or also `DocumentTransactions`?
- Does a "Perlu revisi" claim (owned by an org, waiting on the claimant) ever expire? Proposed: no, but remind
  the claimant weekly; the org can decline.
- Does the owning org see the claimant's email (for contact), or name only everywhere?
- Accept WEBP (Android screenshots) for receipts? HEIC is converted by iOS; WEBP would need `sniffDocType` support.
- Keep `submit_claim` in MCP without Turnstile? Ship claimant-only MCP grants later or never?
- Pool section in the digest: one org's digest per user (proposed) or a separate user-level weekly email?
