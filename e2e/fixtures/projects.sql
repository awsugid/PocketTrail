-- Projects S2 fixtures (e2e/projects.mjs). Seeded before the Worker starts.
-- Tag "Workshop" is on movement 1, which funds purposes 1 and 2. Purpose 1 also carries money from the
-- untagged movement 3, so "create project from tag" has untagged money to show.
INSERT INTO tags (id, org_id, name) VALUES (1, 1, 'Workshop');
INSERT INTO transaction_tags (org_id, transaction_id, tag_id) VALUES (1, 1, 1);
INSERT INTO allocations (org_id, purpose_id, transaction_id, amount_minor, responsible_membership_id, created_at)
VALUES (1, 1, 3, 5000000, NULL, 0);
