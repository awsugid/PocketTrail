-- Per-user interface and email language (additive: one nullable column on users;
-- NULL means "no saved choice", which resolves to the default, Bahasa Indonesia,
-- so existing rows and older code are unaffected). Values mirror the locales in
-- project.inlang/settings.json: 'id' and 'en'. See docs/i18n.md and ADR 0011.
ALTER TABLE users ADD COLUMN language TEXT CHECK (language IS NULL OR language IN ('id', 'en'));
