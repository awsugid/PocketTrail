-- OAuth grants may cover every organization the user has joined, evaluated live
-- per request. Existing grants keep all_orgs=0 and stay bound to their org.
ALTER TABLE mcp_grants ADD COLUMN all_orgs INTEGER NOT NULL DEFAULT 0;
