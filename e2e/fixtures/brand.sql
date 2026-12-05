-- Synthetic invitation for the brand/auth screenshots in e2e/ui.mjs. The raw
-- token is 'ui-brand-invite-token-0000000000000'; only its SHA-256 hash is stored, as deliverMail would.
INSERT INTO invitations (id, org_id, email, role_id, invited_by, created_at, expires_at)
  VALUES ('ui-brand-invite', 1, 'newmember@example.test', 4, 'alice', 0, 4102444800000);
INSERT INTO invitation_mail (invitation_id, token_hash, status, created_at, sent_at)
  VALUES ('ui-brand-invite', '7f3ba2461bb810abddd6f8708767d7714272e618da2415f52736c25d915a6492', 'sent', 0, 0);
-- A verified Google user who belongs to no organization: the wrong account
-- for the invitation above, and the "no access" visitor.
INSERT INTO users (id, email, name, google_sub, is_platform_admin, created_at)
  VALUES ('g:ui-rina', 'rina@example.test', 'Rina (synthetic)', 'ui-rina', 0, 0);
