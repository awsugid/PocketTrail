-- Support legacy Pretix events that record check-outs as `entry` scans on a
-- separate Commitment Fee / Check-out check-in list instead of `exit` scans on
-- a single list.

ALTER TABLE projects ADD COLUMN pretix_checkin_type TEXT NOT NULL DEFAULT 'exit'
  CHECK(pretix_checkin_type IN ('exit', 'entry'));
