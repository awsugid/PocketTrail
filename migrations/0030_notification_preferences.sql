-- Per-user email notification preferences (additive: one new table).
-- Only opt-outs are stored; a missing row means the category is on, so existing
-- users, older code and a rollback are unaffected. The choice follows the user to
-- every organization and is independent of an organization's notifications_enabled
-- and of per-transaction suppression. Categories are fixed by the CHECK; the
-- claims categories exist before the claims feature does. See CONTEXT.md
-- "Notification preference" and docs/plans/reimbursement-claims.md section 3.13.
CREATE TABLE user_notification_optouts (
  user_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL CHECK (category IN ('claim_pool','claim_updates','claim_queue','digest','mentions','assignments')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, category)
);
