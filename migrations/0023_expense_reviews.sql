-- Whole-expense review rounds. A decision already recorded on the bank
-- transaction (status approved / changes_requested), or on every purpose of a
-- fully allocated expense, is carried forward as a decided round. Partial or
-- pending purpose decisions remain in purpose_audit and are never promoted.
-- Existing historical purpose exemptions do not exempt a whole expense
-- (including splits).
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

-- Decisions recorded on the bank transaction itself stay decisions. The decider
-- falls back through the audit trail to the submitter and finally the org's first
-- member, so a legacy row never loses its approval merely for a missing actor.
INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,outcome,decided_at,decided_by_membership_id,note)
SELECT 'legacy-decision-'||x.id,x.org_id,x.id,x.revision,
 COALESCE(x.submitted_at,x.decided_at),
 COALESCE(x.submitted_by,x.decider),x.status,x.decided_at,x.decider,x.approval_note
FROM (
 SELECT t.id,t.org_id,t.revision,t.status,t.approval_note,
  COALESCE(t.approved_at,d.created_at,t.updated_at) AS decided_at,
  COALESCE(t.approved_by_membership_id,d.actor_membership_id,s.actor_membership_id,(SELECT MIN(m.id) FROM memberships m WHERE m.org_id=t.org_id)) AS decider,
  s.created_at AS submitted_at,s.actor_membership_id AS submitted_by
 FROM transactions t
 LEFT JOIN transaction_audit s ON s.id=(SELECT MAX(s2.id) FROM transaction_audit s2 WHERE s2.transaction_id=t.id AND s2.action='documentation_submitted')
 LEFT JOIN transaction_audit d ON d.id=(SELECT MAX(d2.id) FROM transaction_audit d2 WHERE d2.transaction_id=t.id AND d2.action IN ('approved','changes_requested'))
 WHERE t.amount_minor<0 AND t.status IN ('approved','changes_requested')
) x WHERE x.decider IS NOT NULL;

-- An allocated expense whose purposes were all approved (and whose allocation is
-- exact) was fully approved under the per-purpose model.
INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,outcome,decided_at,decided_by_membership_id,note)
SELECT 'legacy-decision-'||x.id,x.org_id,x.id,x.revision,COALESCE(x.submitted_at,x.decided_at),COALESCE(x.submitted_by,x.decider),'approved',x.decided_at,x.decider,x.note
FROM (
 SELECT t.id,t.org_id,t.revision,
  (SELECT MAX(p.approved_at) FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id) AS decided_at,
  COALESCE((SELECT p.approved_by_membership_id FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id ORDER BY p.approved_at DESC,p.id DESC LIMIT 1),s.actor_membership_id,(SELECT MIN(m.id) FROM memberships m WHERE m.org_id=t.org_id)) AS decider,
  COALESCE((SELECT p.approval_note FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id ORDER BY p.approved_at DESC,p.id DESC LIMIT 1),'') AS note,
  s.created_at AS submitted_at,s.actor_membership_id AS submitted_by
 FROM transactions t
 LEFT JOIN transaction_audit s ON s.id=(SELECT MAX(s2.id) FROM transaction_audit s2 WHERE s2.transaction_id=t.id AND s2.action='documentation_submitted')
 WHERE t.amount_minor<0 AND t.status='pending'
 AND EXISTS(SELECT 1 FROM allocations a WHERE a.transaction_id=t.id)
 AND NOT EXISTS(SELECT 1 FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id AND (p.kind!='expense' OR p.status!='approved'))
 AND (SELECT SUM(amount_minor) FROM allocations WHERE transaction_id=t.id)=-t.amount_minor
 AND NOT EXISTS(SELECT 1 FROM expense_review_requests r WHERE r.transaction_id=t.id)
) x WHERE x.decider IS NOT NULL AND x.decided_at IS NOT NULL;

-- Purposes an expense was allocated to keep their responsible members in the
-- expense's conflict set after reallocation. Snapshotted when an allocation row
-- is removed or re-pointed (current + historical purpose members and the
-- allocation override), so reallocating P1 -> P2 cannot launder P1's members.
CREATE TABLE expense_purpose_responsible_history (
 transaction_id INTEGER NOT NULL REFERENCES transactions(id),
 purpose_id INTEGER NOT NULL REFERENCES purposes(id),
 membership_id INTEGER NOT NULL REFERENCES memberships(id),
 since INTEGER NOT NULL,
 PRIMARY KEY(transaction_id,purpose_id,membership_id)
);
CREATE TRIGGER expense_purpose_responsible_snapshot_delete BEFORE DELETE ON allocations
BEGIN
 INSERT OR IGNORE INTO expense_purpose_responsible_history(transaction_id,purpose_id,membership_id,since)
 SELECT OLD.transaction_id,OLD.purpose_id,x.membership_id,CAST(strftime('%s','now') AS INTEGER)*1000 FROM (
  SELECT OLD.responsible_membership_id AS membership_id WHERE OLD.responsible_membership_id IS NOT NULL
  UNION SELECT membership_id FROM purpose_responsibles WHERE purpose_id=OLD.purpose_id
  UNION SELECT membership_id FROM purpose_responsible_history WHERE purpose_id=OLD.purpose_id
 ) x;
END;
CREATE TRIGGER expense_purpose_responsible_snapshot_update AFTER UPDATE OF transaction_id,purpose_id,responsible_membership_id ON allocations
WHEN OLD.transaction_id IS NOT NEW.transaction_id OR OLD.purpose_id IS NOT NEW.purpose_id OR OLD.responsible_membership_id IS NOT NEW.responsible_membership_id
BEGIN
 INSERT OR IGNORE INTO expense_purpose_responsible_history(transaction_id,purpose_id,membership_id,since)
 SELECT OLD.transaction_id,OLD.purpose_id,x.membership_id,CAST(strftime('%s','now') AS INTEGER)*1000 FROM (
  SELECT OLD.responsible_membership_id AS membership_id WHERE OLD.responsible_membership_id IS NOT NULL
  UNION SELECT membership_id FROM purpose_responsibles WHERE purpose_id=OLD.purpose_id
  UNION SELECT membership_id FROM purpose_responsible_history WHERE purpose_id=OLD.purpose_id
 ) x;
END;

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
FROM allocations a JOIN purpose_responsible_history r ON r.purpose_id=a.purpose_id
UNION
SELECT t.org_id,t.id,h.membership_id,'formerly_responsible_for_purpose',h.purpose_id
FROM expense_purpose_responsible_history h JOIN transactions t ON t.id=h.transaction_id;

-- Approval needs someone able to answer for the expense: the transaction-level
-- and split responsibles must be current members and every allocation needs at
-- least one current member in its effective responsibility set (when it has one).
CREATE VIEW expense_responsibility_gaps AS
SELECT t.org_id,t.id AS transaction_id FROM transactions t JOIN memberships m ON m.id=t.responsible_membership_id WHERE m.removed_at IS NOT NULL
UNION
SELECT t.org_id,t.id FROM transaction_splits s JOIN transactions t ON t.id=s.transaction_id JOIN memberships m ON m.id=s.responsible_membership_id WHERE m.removed_at IS NOT NULL
UNION
SELECT a.org_id,a.transaction_id FROM allocations a JOIN transactions t ON t.id=a.transaction_id
WHERE EXISTS(SELECT 1 FROM memberships m WHERE m.id IN (
 SELECT a.responsible_membership_id WHERE a.responsible_membership_id IS NOT NULL
 UNION SELECT pr.membership_id FROM purpose_responsibles pr WHERE pr.purpose_id=a.purpose_id AND a.responsible_membership_id IS NULL
 UNION SELECT t.responsible_membership_id WHERE a.responsible_membership_id IS NULL AND t.responsible_membership_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM purpose_responsibles pr WHERE pr.purpose_id=a.purpose_id)
))
AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.removed_at IS NULL AND m.id IN (
 SELECT a.responsible_membership_id WHERE a.responsible_membership_id IS NOT NULL
 UNION SELECT pr.membership_id FROM purpose_responsibles pr WHERE pr.purpose_id=a.purpose_id AND a.responsible_membership_id IS NULL
 UNION SELECT t.responsible_membership_id WHERE a.responsible_membership_id IS NULL AND t.responsible_membership_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM purpose_responsibles pr WHERE pr.purpose_id=a.purpose_id)
));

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
WHEN OLD.transaction_id IS NOT NEW.transaction_id OR OLD.purpose_id IS NOT NEW.purpose_id OR OLD.amount_minor IS NOT NEW.amount_minor
 OR OLD.responsible_membership_id IS NOT NEW.responsible_membership_id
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

-- Only a change to what counts as evidence is material. Re-homing an unassigned
-- transaction document onto a purpose already allocated to that expense keeps
-- the reviewed evidence set intact.
CREATE TRIGGER expense_review_documents_update AFTER UPDATE ON documents
WHEN (OLD.kind='evidence' OR NEW.kind='evidence')
 AND (OLD.kind IS NOT NEW.kind OR OLD.superseded IS NOT NEW.superseded OR OLD.transaction_id IS NOT NEW.transaction_id OR OLD.purpose_id IS NOT NEW.purpose_id)
 AND NOT (OLD.kind='evidence' AND NEW.kind='evidence' AND OLD.superseded IS NEW.superseded AND OLD.purpose_id IS NULL AND NEW.transaction_id IS NULL
  AND EXISTS(SELECT 1 FROM allocations a WHERE a.transaction_id=OLD.transaction_id AND a.purpose_id=NEW.purpose_id))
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
