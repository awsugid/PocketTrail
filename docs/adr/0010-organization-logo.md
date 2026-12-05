# 0010: Organization logo: hash-addressed public image in R2, strict upload validation

## Status

Accepted

## Context

Organizations want their own identity in the app shell, the organization switcher, invitation and digest emails, and MCP clients. Emails and non-browser clients cannot present a session cookie, so the image must be fetchable without one. A logo is also untrusted user content (an SVG can carry script), and production applies D1 migrations automatically before the new Worker is live (ADR 0007).

## Decision

1. **Storage.** The file lives in the existing `DOCUMENTS` R2 bucket under `org-logos/<org id>/<sha256>.<ext>`. Metadata (`logo_key`, content type, original file name, size, dimensions, who and when) is nullable columns on `organizations` (`migrations/0026_org_logo.sql`, additive; `logo_key IS NULL` means no logo).
2. **Public, hash-addressed serving.** `GET /org-logo/<org id>/<sha256>.<ext>` (`src/routes/org-logo`) needs no session and never reads D1. The content hash makes the URL unguessable and unique per upload, so responses are `public, max-age=31536000, immutable` with `X-Content-Type-Options: nosniff`; SVG also gets `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`. The image is therefore public to anyone holding its link; the settings page says so. Replacing or removing a logo deletes the old object, so old addresses stop resolving.
3. **Validation by bytes, rejecting rather than sanitizing.** PNG, JPG, WEBP by magic bytes, SVG by a strict single-pass scan (`src/lib/org_logo.ts`): any script, `foreignObject`, animation, event handler, external or non-fragment reference, entity declaration or unquoted attribute rejects the file; no sanitizer dependency. Maximum 1 MB and 4096 px per side. A non-square or small logo only warns. File name and browser content type never decide the type.
4. **Permission.** Changing the logo needs `ManageRoles`, the strongest organization-settings permission (a holder can already grant themselves every other permission). Every member can see the logo. Changes write `org.logo_changed` / `org.logo_removed` audit events in the same D1 batch as the row update.
5. **Display and clients.** `orgLogoUrl(org, appOrigin?)` (`src/lib/server/org_logo.ts`) returns the relative path for pages and an absolute URL (APP_ORIGIN) for email and MCP `list_organizations.logoUrl`. `OrgAvatar` shows the logo or an initials monogram; `initials()` in `src/lib/components/list/helpers.ts` is the single initials rule for people and organizations.

## Consequences

- Rolling back the Worker after this migration is safe: older code ignores the extra columns.
- A logo is public by design; nothing sensitive may be uploaded as one.
- Stale R2 objects are possible if a delete fails after the row changed; they are harmless and unreferenced.
- Emails that embedded a replaced logo will show a broken image for that old copy; a later co-branding change reads the current URL when each email is built.
