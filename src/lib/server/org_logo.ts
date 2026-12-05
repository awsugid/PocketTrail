// Organization logo: upload, replace, remove and the public URL.
//
// Storage: R2 `org-logos/<org id>/<sha256>.<ext>` (DOCUMENTS bucket). The hash
// is part of the key, so a URL never changes meaning: replacing the logo moves
// the organization to a new key and deletes the old object. Files are served
// publicly by routes/org-logo (emails embed them); the unguessable hash is the
// only secret, and nothing about the logo is sensitive. Metadata lives on the
// organizations row (migration 0026).
//
// Who may change it: ManageRoles, the strongest org-settings permission (a
// holder can already grant themselves every other permission), so nobody gains
// a say over the organization's identity they could not obtain anyway.
import { error } from '@sveltejs/kit';
import type { D1Database, R2Bucket } from '#lib/d1.ts';
import { inspectLogo, logoKey, logoPathOfKey, LOGO_MAX_BYTES, LOGO_FORMATS_LABEL } from '#lib/org_logo.ts';
import { committed, committedIfChanged } from './audit';
import type { Permission } from './permissions';
import { nowMs } from './db';

export const LOGO_PERMISSION: Permission = 'ManageRoles';

/** What logo changes need from a request context (TenantContext satisfies it). */
export interface LogoCtx {
	db: D1Database;
	user: { id: string };
	org: { id: number; slug: string; logo_key: string | null };
	can(permission: Permission): boolean;
}

/** Public URL of an organization's logo, or null when it has none. Relative
 * (`/org-logo/…`) for pages; pass the deployment's APP_ORIGIN for an absolute
 * URL (email, MCP). A malformed origin yields the relative path. */
export function orgLogoUrl(org: { logo_key?: string | null }, appOrigin?: string | null): string | null {
	const path = logoPathOfKey(org.logo_key);
	if (!path) return null;
	return appOrigin ? `${appOrigin.replace(/\/+$/, '')}${path}` : path;
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** The user's file name made safe to store and show: base name only, no
 * control characters, bounded length. Never used to decide the file's type. */
export function cleanFilename(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const clean = [...base].filter((char) => char >= ' ' && char !== '\u007f').join('').trim();
	return (clean || 'logo').slice(0, 120);
}

function requirePermission(ctx: LogoCtx) {
	if (!ctx.can(LOGO_PERMISSION)) throw error(403, 'Access denied: only members who can manage roles may change the organization logo.');
}

function requireBucket(bucket: R2Bucket | null | undefined): R2Bucket {
	if (!bucket) throw error(503, 'Logo storage is not configured.');
	return bucket;
}

/** Best effort: a stale object is only wasted space, never a wrong logo. */
async function dropObject(bucket: R2Bucket, key: string | null) {
	if (!key) return;
	try {
		await bucket.delete(key);
	} catch {
		// The row is the source of truth; an orphaned object is harmless.
	}
}

/** POST ?/upload. Validates the bytes, stores the object, points the
 * organization at it (audited in the same batch), then deletes the old object.
 * Returns non-blocking advice (for example "not square"). */
export async function uploadOrgLogo(ctx: LogoCtx, bucket: R2Bucket | null | undefined, form: FormData): Promise<{ warnings: string[] }> {
	requirePermission(ctx);
	const value = form.get('logo');
	const file = value instanceof File ? value : null;
	if (!file || file.size === 0) throw error(400, `Choose a logo (${LOGO_FORMATS_LABEL}, up to 1 MB).`);
	if (file.size > LOGO_MAX_BYTES) throw error(400, 'The logo must be 1 MB or smaller.');
	const bytes = new Uint8Array(await file.arrayBuffer());
	const checked = inspectLogo(bytes);
	if (!checked.ok) throw error(400, checked.message);
	const store = requireBucket(bucket);

	const { logo } = checked;
	const hash = hex(await crypto.subtle.digest('SHA-256', bytes));
	const key = logoKey(ctx.org.id, hash, logo.ext);
	const previous = ctx.org.logo_key;
	await store.put(key, bytes, { httpMetadata: { contentType: logo.contentType } });
	try {
		await ctx.db.batch([
			ctx.db
				.prepare('UPDATE organizations SET logo_key=?1,logo_content_type=?2,logo_filename=?3,logo_size_bytes=?4,logo_width=?5,logo_height=?6,logo_updated_at=?7,logo_updated_by=?8 WHERE id=?9')
				.bind(key, logo.contentType, cleanFilename(file.name), bytes.length, logo.width === null ? null : Math.round(logo.width), logo.height === null ? null : Math.round(logo.height), nowMs(), ctx.user.id, ctx.org.id),
			committed(ctx.db, ctx.org.id, ctx.user.id, 'org.logo_changed', `organization:${ctx.org.slug}`)
		]);
	} catch (cause) {
		if (key !== previous) await dropObject(store, key);
		throw cause;
	}
	if (previous && previous !== key) await dropObject(store, previous);
	return { warnings: checked.warnings };
}

/** POST ?/remove. A no-op (and no audit row) when there is no logo. */
export async function removeOrgLogo(ctx: LogoCtx, bucket: R2Bucket | null | undefined): Promise<void> {
	requirePermission(ctx);
	const store = requireBucket(bucket);
	const previous = ctx.org.logo_key;
	await ctx.db.batch([
		ctx.db
			.prepare('UPDATE organizations SET logo_key=NULL,logo_content_type=NULL,logo_filename=NULL,logo_size_bytes=NULL,logo_width=NULL,logo_height=NULL,logo_updated_at=NULL,logo_updated_by=NULL WHERE id=?1 AND logo_key IS NOT NULL')
			.bind(ctx.org.id),
		committedIfChanged(ctx.db, ctx.org.id, ctx.user.id, 'org.logo_removed', `organization:${ctx.org.slug}`)
	]);
	await dropObject(store, previous);
}
