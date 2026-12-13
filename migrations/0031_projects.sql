-- Projects (ADR 0013-0015): a project groups purposes; expected amounts sit beside
-- recorded amounts and never count as money; one encrypted ticketing connection per
-- organization; ManagePurposes / ManageProjects grants.
--
-- Additive only (ADR 0007): new tables, new nullable columns, and role grants that
-- only add permissions. The previous Worker ignores all of it.

CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 300),
  start_date TEXT,            -- YYYY-MM-DD (Asia/Jakarta)
  end_date TEXT,              -- YYYY-MM-DD
  notes TEXT NOT NULL DEFAULT '',
  pretix_event_slug TEXT,
  pretix_checkin_list_id INTEGER,
  -- Manual ticket figures, used when there is no Pretix link.
  fee_per_ticket_minor INTEGER CHECK(fee_per_ticket_minor IS NULL OR fee_per_ticket_minor >= 0),
  tickets_sold INTEGER CHECK(tickets_sold IS NULL OR tickets_sold >= 0),
  check_outs INTEGER CHECK(check_outs IS NULL OR check_outs >= 0),
  synced_at INTEGER,          -- epoch ms of the last Pretix sync
  created_by_membership_id INTEGER REFERENCES memberships(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX project_org_name ON projects(org_id, lower(name));

-- A purpose belongs to at most one project.
ALTER TABLE purposes ADD COLUMN project_id INTEGER REFERENCES projects(id);
CREATE INDEX purpose_project ON purposes(project_id);

-- Expected amount: a ticketing or manual figure shown beside the recorded amount.
-- Never part of any money in / out / net total.
ALTER TABLE purposes ADD COLUMN expected_minor INTEGER CHECK(expected_minor IS NULL OR expected_minor >= 0);
ALTER TABLE purposes ADD COLUMN expected_source TEXT CHECK(expected_source IS NULL OR expected_source IN ('pretix','manual'));
ALTER TABLE purposes ADD COLUMN expected_at INTEGER;

-- One ticketing connection per organization. The token is AES-GCM encrypted
-- (key derived from SECRET_SESSION_KEY) and is never returned to clients.
CREATE TABLE org_ticketing_connections (
  org_id INTEGER PRIMARY KEY REFERENCES organizations(id),
  base_url TEXT NOT NULL,
  organizer_slug TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- ManagePurposes: everyone who could create purposes (DocumentTransactions) keeps doing so,
-- and every ManageRoles holder gets ManageProjects plus its prerequisite ManagePurposes.
UPDATE roles SET permissions = json_insert(permissions, '$[#]', 'ManagePurposes')
WHERE json_valid(permissions)
  AND (EXISTS (SELECT 1 FROM json_each(roles.permissions) WHERE value = 'DocumentTransactions')
    OR EXISTS (SELECT 1 FROM json_each(roles.permissions) WHERE value = 'ManageRoles'))
  AND NOT EXISTS (SELECT 1 FROM json_each(roles.permissions) WHERE value = 'ManagePurposes');

UPDATE roles SET permissions = json_insert(permissions, '$[#]', 'ManageProjects')
WHERE json_valid(permissions)
  AND EXISTS (SELECT 1 FROM json_each(roles.permissions) WHERE value = 'ManageRoles')
  AND NOT EXISTS (SELECT 1 FROM json_each(roles.permissions) WHERE value = 'ManageProjects');
