-- Reimbursement claims (ADR 0012, ADR 0001 amendment; plan: docs/plans/reimbursement-claims.md).
-- Strictly additive (ADR 0007): new tables, nullable or defaulted columns and
-- indexes only, so the currently deployed Worker keeps running untouched while
-- this applies. The one non-additive step (the review-conflicts view) is kept
-- apart in 0029_claim_review_conflicts.sql.
-- Money is integer minor units (100 minor = Rp 1); instants are epoch ms in rows.

-- Payout details on the profile: prefill for new claims, snapshotted on the
-- claim at approval. users already has picture (0006) and language (0027).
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
  org_id INTEGER REFERENCES organizations(id),                -- NULL = still in the pool
  purpose_id INTEGER REFERENCES purposes(id),                 -- set on approval
  taken_by_membership_id INTEGER REFERENCES memberships(id),  -- who moved it into org_id
  taken_at INTEGER,
  decided_by_membership_id INTEGER REFERENCES memberships(id),
  decided_by_user_id TEXT REFERENCES users(id),               -- a pool decline has no org
  decided_at INTEGER,
  decision_note TEXT NOT NULL DEFAULT '',
  payout_bank_name TEXT,                                      -- snapshot at approval
  payout_account_number TEXT,
  payout_account_holder TEXT,
  paid_at INTEGER,
  paid_by_membership_id INTEGER REFERENCES memberships(id),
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

-- Receipts (and their replacements on revision) and transfer proof. A pooled
-- receipt has no organization, so it cannot live in documents.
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

-- Thread between the claimant and the owning organization only.
CREATE TABLE claim_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  author_user_id TEXT NOT NULL REFERENCES users(id),
  author_membership_id INTEGER REFERENCES memberships(id),  -- NULL for the claimant
  body_md TEXT NOT NULL,
  actor_type TEXT NOT NULL DEFAULT 'human',                 -- 'AI' via MCP comment_on_claim
  created_at INTEGER NOT NULL
);
CREATE INDEX claim_messages_of ON claim_messages(claim_id, id);

-- Claim history: submit, resubmit, take, decide, pay, withdraw, expire.
CREATE TABLE claim_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  actor_user_id TEXT REFERENCES users(id),                  -- NULL for cron
  org_id INTEGER REFERENCES organizations(id),
  action TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  actor_type TEXT NOT NULL DEFAULT 'human',
  client_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX claim_events_of ON claim_events(claim_id, id);

-- User-addressed claim email; org_id is NULL for the pool stage.
CREATE TABLE claim_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                     -- claim_submitted|claim_decided|claim_paid|claim_expired|claim_reminder|claim_message
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  to_user_id TEXT NOT NULL REFERENCES users(id),
  org_id INTEGER REFERENCES organizations(id),
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  cancelled_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  skipped_reason TEXT                     -- e.g. 'opted_out', 'daily_cap' (set with cancelled_at)
);
CREATE INDEX claim_outbox_due ON claim_outbox(created_at) WHERE sent_at IS NULL AND cancelled_at IS NULL;

-- The purpose born from a claim (one-to-one); drives approval through claims.
ALTER TABLE purposes ADD COLUMN claim_id INTEGER REFERENCES claims(id);
CREATE UNIQUE INDEX purposes_claim ON purposes(claim_id) WHERE claim_id IS NOT NULL;

-- Approval through claims (ADR 0001 amendment). Existing rounds are 'reviewer'.
ALTER TABLE expense_review_requests ADD COLUMN basis TEXT NOT NULL DEFAULT 'reviewer'
  CHECK (basis IN ('reviewer','claims'));
-- Transfer fee accepted on a claims-basis round: 0 when none, at most Rp 6,500
-- (650000 minor).
ALTER TABLE expense_review_requests ADD COLUMN transfer_fee_minor INTEGER NOT NULL DEFAULT 0
  CHECK (transfer_fee_minor BETWEEN 0 AND 650000);
-- The claims a claims-basis round relied on.
CREATE TABLE expense_review_claims (
  request_id TEXT NOT NULL REFERENCES expense_review_requests(id),
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  PRIMARY KEY (request_id, claim_id)
);
CREATE INDEX expense_review_claims_claim ON expense_review_claims(claim_id);
