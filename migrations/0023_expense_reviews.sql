-- Whole-expense review rounds. Legacy purpose decisions remain in purpose_audit;
-- they are deliberately not promoted to decisions on bank transactions. Existing
-- historical purpose exemptions do not exempt a whole expense (including splits).
CREATE TABLE expense_review_requests (
 id TEXT PRIMARY KEY,
 org_id INTEGER NOT NULL REFERENCES organizations(id),
 transaction_id INTEGER NOT NULL REFERENCES transactions(id),
 revision INTEGER NOT NULL,
 requested_at INTEGER NOT NULL,
 requested_by_membership_id INTEGER NOT NULL REFERENCES memberships(id),
 invalidated_at INTEGER,
 outcome TEXT CHECK(outcome IN ('approved','changes_requested')),
 decided_at INTEGER,
 decided_by_membership_id INTEGER REFERENCES memberships(id),
 note TEXT NOT NULL DEFAULT '',
 mutation_token TEXT NOT NULL DEFAULT '',
 UNIQUE(transaction_id,revision)
);
CREATE UNIQUE INDEX expense_review_active ON expense_review_requests(transaction_id) WHERE invalidated_at IS NULL;
CREATE INDEX expense_review_org ON expense_review_requests(org_id,transaction_id);
CREATE TRIGGER expense_review_scope BEFORE INSERT ON expense_review_requests
WHEN NOT EXISTS(SELECT 1 FROM transactions t WHERE t.id=NEW.transaction_id AND t.org_id=NEW.org_id AND t.amount_minor<0)
 OR NOT EXISTS(SELECT 1 FROM memberships m WHERE m.id=NEW.requested_by_membership_id AND m.org_id=NEW.org_id)
BEGIN SELECT RAISE(ABORT,'Invalid expense review scope'); END;

-- Carry forward auditable, still-submitted work as a whole-expense request.
-- Purpose decisions are history, never a synthesized expense decision. A legacy
-- submission without its transaction audit event stays unknown until resubmitted.
INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id)
SELECT 'legacy-'||t.id||'-'||s.id,t.org_id,t.id,t.revision,s.created_at,s.actor_membership_id
FROM transactions t JOIN transaction_audit s ON s.transaction_id=t.id AND s.org_id=t.org_id
 AND s.action='documentation_submitted'
 AND s.id=(SELECT MAX(s2.id) FROM transaction_audit s2 WHERE s2.transaction_id=t.id AND s2.action='documentation_submitted')
WHERE t.amount_minor<0 AND t.status='pending'
AND (
 (EXISTS(SELECT 1 FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id AND p.status='submitted')
  AND NOT EXISTS(SELECT 1 FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id AND (p.status NOT IN ('submitted','approved') OR (trim(p.notes)='' AND NOT EXISTS(SELECT 1 FROM documents d WHERE d.purpose_id=p.id AND d.kind='evidence' AND d.superseded=0))))
  AND (SELECT SUM(amount_minor) FROM allocations WHERE transaction_id=t.id)=-t.amount_minor)
 OR (NOT EXISTS(SELECT 1 FROM allocations a WHERE a.transaction_id=t.id)
  AND trim(t.explanation)!='' AND (trim(t.evidence_unavailable_reason)!='' OR EXISTS(SELECT 1 FROM documents d WHERE d.transaction_id=t.id AND d.kind='evidence' AND d.superseded=0)))
);

-- These views are used both by the read service and the atomic decision guard.
CREATE VIEW expense_review_candidates AS
SELECT m.org_id,m.id AS membership_id,u.name AS display_name,r.name AS role_name,u.picture AS avatar_url
FROM memberships m JOIN users u ON u.id=m.user_id
JOIN roles r ON r.id=m.role_id AND r.org_id=m.org_id
WHERE m.removed_at IS NULL AND m.invited=0
AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ApproveTransactions')
AND NOT EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ExplainOwnActions');

CREATE VIEW expense_review_transaction_conflicts AS
SELECT t.org_id,t.id AS transaction_id,t.responsible_membership_id AS membership_id,'responsible_for_transaction' AS reason,NULL AS purpose_id
FROM transactions t WHERE t.responsible_membership_id IS NOT NULL
UNION
SELECT t.org_id,t.id,h.membership_id,'formerly_responsible_for_transaction',NULL
FROM transactions t JOIN responsible_history h ON h.transaction_id=t.id
UNION
SELECT t.org_id,t.id,s.responsible_membership_id,'responsible_for_transaction',NULL
FROM transactions t JOIN transaction_splits s ON s.transaction_id=t.id WHERE s.responsible_membership_id IS NOT NULL;

CREATE VIEW expense_review_conflicts AS
SELECT * FROM expense_review_transaction_conflicts
UNION
SELECT a.org_id,a.transaction_id,a.responsible_membership_id,'responsible_for_purpose',a.purpose_id
FROM allocations a WHERE a.responsible_membership_id IS NOT NULL
UNION
SELECT a.org_id,a.transaction_id,r.membership_id,'responsible_for_purpose',a.purpose_id
FROM allocations a JOIN purpose_responsibles r ON r.purpose_id=a.purpose_id
UNION
SELECT a.org_id,a.transaction_id,r.membership_id,'formerly_responsible_for_purpose',a.purpose_id
FROM allocations a JOIN purpose_responsible_history r ON r.purpose_id=a.purpose_id;

-- Invalidation preserves the old round/decision and makes outstanding forms stale.
CREATE TRIGGER expense_review_invalidated AFTER UPDATE OF invalidated_at ON expense_review_requests
WHEN OLD.invalidated_at IS NULL AND NEW.invalidated_at IS NOT NULL
BEGIN
 UPDATE transactions SET status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note='',revision=revision+1
 WHERE id=NEW.transaction_id;
 UPDATE purposes SET status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note=''
 WHERE kind='expense' AND id IN (SELECT purpose_id FROM allocations WHERE transaction_id=NEW.transaction_id);
END;
CREATE TRIGGER expense_review_txn_edit AFTER UPDATE OF explanation,evidence_unavailable_reason,responsible_membership_id,amount_minor ON transactions
WHEN OLD.explanation IS NOT NEW.explanation OR OLD.evidence_unavailable_reason IS NOT NEW.evidence_unavailable_reason
 OR OLD.responsible_membership_id IS NOT NEW.responsible_membership_id OR OLD.amount_minor IS NOT NEW.amount_minor
BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE transaction_id=NEW.id AND invalidated_at IS NULL;
END;
CREATE TRIGGER expense_review_purpose_edit AFTER UPDATE OF notes,name,kind ON purposes
WHEN OLD.notes IS NOT NEW.notes OR OLD.name IS NOT NEW.name OR OLD.kind IS NOT NEW.kind
BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=NEW.id) AND invalidated_at IS NULL;
END;
CREATE TRIGGER expense_review_allocations_insert AFTER INSERT ON allocations

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_allocations_update AFTER UPDATE ON allocations

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id UNION SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_allocations_delete AFTER DELETE ON allocations

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id);
END;

CREATE TRIGGER expense_review_purpose_responsibles_insert AFTER INSERT ON purpose_responsibles

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_purpose_responsibles_update AFTER UPDATE ON purpose_responsibles

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_purpose_responsibles_delete AFTER DELETE ON purpose_responsibles

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id);
END;

CREATE TRIGGER expense_review_purpose_responsible_history_insert AFTER INSERT ON purpose_responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_purpose_responsible_history_update AFTER UPDATE ON purpose_responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_purpose_responsible_history_delete AFTER DELETE ON purpose_responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id);
END;

CREATE TRIGGER expense_review_responsible_history_insert AFTER INSERT ON responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_responsible_history_update AFTER UPDATE ON responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id UNION SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_responsible_history_delete AFTER DELETE ON responsible_history

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id);
END;

CREATE TRIGGER expense_review_transaction_splits_insert AFTER INSERT ON transaction_splits

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_transaction_splits_update AFTER UPDATE ON transaction_splits

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id UNION SELECT NEW.transaction_id);
END;

CREATE TRIGGER expense_review_transaction_splits_delete AFTER DELETE ON transaction_splits

BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id);
END;

CREATE TRIGGER expense_review_documents_insert AFTER INSERT ON documents
WHEN NEW.kind='evidence'
BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT NEW.transaction_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_documents_update AFTER UPDATE ON documents
WHEN OLD.kind='evidence' OR NEW.kind='evidence'
BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id UNION SELECT NEW.transaction_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=NEW.purpose_id);
END;

CREATE TRIGGER expense_review_documents_delete AFTER DELETE ON documents
WHEN OLD.kind='evidence'
BEGIN
 UPDATE expense_review_requests SET invalidated_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE invalidated_at IS NULL AND transaction_id IN (SELECT OLD.transaction_id UNION SELECT transaction_id FROM allocations WHERE purpose_id=OLD.purpose_id);
END;
