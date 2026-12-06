-- Claims e2e (e2e/claims.mjs): 'erin' is signed in but belongs to no
-- organization and has never saved payout details, so she exercises the
-- first-claim path (payout fields shown) and then the prefilled one.
INSERT INTO users (id, email, name, is_platform_admin, created_at)
  VALUES ('erin', 'erin@example.test', 'Erin (fixture)', 0, 0);
