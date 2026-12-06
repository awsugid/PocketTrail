-- Claimant exclusion in whole-expense review (ADR 0001 amendment, ADR 0002).
-- A claimant who is also a member of the organization must not review the
-- payout that repays their own claim. The claim approver is already excluded
-- (they become responsible for the claim purpose); the claimant is the one
-- participant the existing rules do not reach.
--
-- This is the single non-additive statement of the claims work (ADR 0007), so
-- it lives alone for review. It stays safe for the Worker that is still
-- serving while it applies and for existing data:
--  * the view keeps exactly its columns (org_id, transaction_id, membership_id,
--    reason, purpose_id) and every branch it had, verbatim from
--    0023_expense_reviews.sql, so nobody excluded before is released;
--  * the only change is one extra UNION branch, which yields no rows until a
--    purposes.claim_id is set (0028 added that column, all NULL today);
--  * nothing references the view (no view, trigger or index depends on it), so
--    dropping and recreating it in this file cannot orphan anything. Wrangler
--    applies a migration file as one unit, so the gap between the two
--    statements is not observable to requests; at worst a request landing in
--    it fails and retries.
--  * D1 allows at most 5 terms in one compound SELECT, and the old view already
--    used 5, so the purpose-level branches move into a new helper view
--    (expense_review_purpose_conflicts, 5 terms) and the rebuilt view is the
--    union of the two views (2 terms). Same rows, same columns.
--  * the new reason 'claimant_of_claim_purpose' cannot appear before the claim
--    services exist, so the previously deployed code never reads it.
-- The new branch matches every membership (any state) of the claimant's user in
-- the allocation's organization, so leaving the organization later does not
-- clear the exclusion, like the "formerly responsible" branches.
DROP VIEW expense_review_conflicts;

CREATE VIEW expense_review_purpose_conflicts AS
SELECT a.org_id,a.transaction_id,a.responsible_membership_id AS membership_id,'responsible_for_purpose' AS reason,a.purpose_id
FROM allocations a WHERE a.responsible_membership_id IS NOT NULL
UNION
SELECT a.org_id,a.transaction_id,r.membership_id,'responsible_for_purpose',a.purpose_id
FROM allocations a JOIN purpose_responsibles r ON r.purpose_id=a.purpose_id
UNION
SELECT a.org_id,a.transaction_id,r.membership_id,'formerly_responsible_for_purpose',a.purpose_id
FROM allocations a JOIN purpose_responsible_history r ON r.purpose_id=a.purpose_id
UNION
SELECT t.org_id,t.id,h.membership_id,'formerly_responsible_for_purpose',h.purpose_id
FROM expense_purpose_responsible_history h JOIN transactions t ON t.id=h.transaction_id
UNION
SELECT a.org_id,a.transaction_id,m.id,'claimant_of_claim_purpose',a.purpose_id
FROM allocations a
JOIN purposes p ON p.id=a.purpose_id AND p.claim_id IS NOT NULL
JOIN claims c ON c.id=p.claim_id
JOIN memberships m ON m.user_id=c.claimant_user_id AND m.org_id=a.org_id;

CREATE VIEW expense_review_conflicts AS
SELECT * FROM expense_review_transaction_conflicts
UNION
SELECT * FROM expense_review_purpose_conflicts;
