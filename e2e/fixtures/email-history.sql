-- One synthetic digest in the email log. Seeded BEFORE the Worker starts (see e2e/email-history.mjs):
-- writing to the local D1 from a second wrangler process while `wrangler dev` holds it is racy.
INSERT INTO email_log (org_id,kind,to_membership_id,to_address,from_address,subject,text_body,html_body,status,created_at)
VALUES (1,'digest',1,'alice@example.test','sender@example.test','Synthetic digest','Documentation due','<h1>Documentation due</h1>','sent',1767225600000);
