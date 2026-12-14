-- Paired zero-sum offsetting transfers (ADR 0016).
-- Allows authorized reviewers (ApproveTransactions) to ignore test transfers,
-- mistransfers + reversals, or internal bounces only as a balanced group whose
-- signed amounts sum to 0. Rows stay in `transactions` so bank-statement import
-- deduplication and closing balances remain intact.

CREATE TABLE transaction_offset_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 2000),
  created_by_membership_id INTEGER NOT NULL REFERENCES memberships(id),
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_txn_offset_groups_org ON transaction_offset_groups(org_id);

ALTER TABLE transactions ADD COLUMN offset_group_id INTEGER REFERENCES transaction_offset_groups(id);

CREATE INDEX idx_transactions_offset_group ON transactions(org_id, offset_group_id) WHERE offset_group_id IS NOT NULL;
