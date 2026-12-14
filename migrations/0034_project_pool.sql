-- Project transaction pool (amends ADR 0013): bank transactions can be linked
-- to a project pool so Sum(Project Purposes) reconciles against Sum(Project
-- Transactions) and auto-allocates into `allocations` (exact 1:1 matches first,
-- then deterministic distribution for pooled transfers) while preserving
-- per-transaction whole-expense approval (ADR 0001) and separation of duties
-- (ADR 0002).
--
-- Additive only (ADR 0007): one new table ignored by the previous Worker.

CREATE TABLE project_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id),
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  added_by_membership_id INTEGER REFERENCES memberships(id),
  created_at INTEGER NOT NULL,
  UNIQUE(org_id, project_id, transaction_id)
);

CREATE INDEX project_transactions_project ON project_transactions(org_id, project_id);
CREATE INDEX project_transactions_txn ON project_transactions(org_id, transaction_id);
