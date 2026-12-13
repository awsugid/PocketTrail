-- Projects S3b: identify the two generated ticket purposes of a project by a column
-- instead of purpose_audit marker rows.
--
-- Additive only (ADR 0007): one new nullable column and a partial unique index.
-- The previous Worker ignores both.

ALTER TABLE purposes ADD COLUMN ticket_role TEXT CHECK(ticket_role IS NULL OR ticket_role IN ('collected','refund'));
CREATE UNIQUE INDEX purpose_project_ticket_role ON purposes(project_id, ticket_role) WHERE ticket_role IS NOT NULL;

-- Backfill from the S3a marker rows (latest marker per purpose wins; skip if the project already has the role).
UPDATE purposes SET ticket_role = (
  SELECT json_extract(a.details,'$.role') FROM purpose_audit a
  WHERE a.purpose_id = purposes.id AND a.action = 'ticket_purpose' ORDER BY a.id DESC LIMIT 1
)
WHERE project_id IS NOT NULL AND ticket_role IS NULL
  AND (SELECT json_extract(a.details,'$.role') FROM purpose_audit a WHERE a.purpose_id = purposes.id AND a.action = 'ticket_purpose' ORDER BY a.id DESC LIMIT 1) IN ('collected','refund')
  AND id = (
    SELECT MIN(p2.id) FROM purposes p2
    WHERE p2.project_id = purposes.project_id
      AND (SELECT json_extract(a.details,'$.role') FROM purpose_audit a WHERE a.purpose_id = p2.id AND a.action = 'ticket_purpose' ORDER BY a.id DESC LIMIT 1)
        = (SELECT json_extract(a.details,'$.role') FROM purpose_audit a WHERE a.purpose_id = purposes.id AND a.action = 'ticket_purpose' ORDER BY a.id DESC LIMIT 1)
  );
