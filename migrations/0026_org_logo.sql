-- Organization logo (additive: nullable columns on organizations only; a NULL
-- logo_key means "no logo", so existing rows and older code are unaffected).
-- The image itself lives in R2 under logo_key (org-logos/<org id>/<sha256>.<ext>);
-- the content hash in the key changes on every replace, so public URLs are
-- immutable and unguessable. Dimensions are best effort (NULL when unreadable).
ALTER TABLE organizations ADD COLUMN logo_key TEXT;
ALTER TABLE organizations ADD COLUMN logo_content_type TEXT;
ALTER TABLE organizations ADD COLUMN logo_filename TEXT;
ALTER TABLE organizations ADD COLUMN logo_size_bytes INTEGER;
ALTER TABLE organizations ADD COLUMN logo_width INTEGER;
ALTER TABLE organizations ADD COLUMN logo_height INTEGER;
ALTER TABLE organizations ADD COLUMN logo_updated_at INTEGER;
ALTER TABLE organizations ADD COLUMN logo_updated_by TEXT;
