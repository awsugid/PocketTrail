-- Claims e2e (e2e/claims.mjs): 'erin' is signed in but belongs to no
-- organization and has never saved payout details, so she exercises the
-- first-claim path (payout fields shown) and then the prefilled one.
INSERT INTO users (id, email, name, is_platform_admin, created_at)
  VALUES ('erin', 'erin@example.test', 'Erin (fixture)', 0, 0);

-- Reviewer UI (package G): 'dina' is another claimant with no membership and saved
-- payout details; her claims go through the pool, Minta revisi, approval and payment.
INSERT INTO users (id, email, name, is_platform_admin, payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at, created_at)
  VALUES ('dina', 'dina@example.test', 'Dina (fixture)', 0, 'DEMO Bank', '4455667788', 'Dina Fixture', 0, 0);
