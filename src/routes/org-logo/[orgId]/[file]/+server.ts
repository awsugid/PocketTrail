import { error } from '@sveltejs/kit';
import { bindings } from '#lib/server/auth.ts';
import { r2Bytes } from '#lib/d1.ts';
import { LOGO_KEY_PATTERN, LOGO_TYPES, type LogoExt } from '#lib/org_logo.ts';
import type { RequestHandler } from './$types';

// Public organization logo. No session on purpose: invitation and digest emails
// embed it, and the content hash in the address is both the cache key and the
// only (unguessable) handle. A replaced or removed logo is deleted from R2, so
// its old address simply stops resolving. Never reads D1.
export const GET: RequestHandler = async (event) => {
	const key = `org-logos/${event.params.orgId}/${event.params.file}`;
	const match = LOGO_KEY_PATTERN.exec(key);
	if (!match) throw error(404, 'Not found.');
	const [, , hash, ext] = match as unknown as [string, string, string, LogoExt];
	const bucket = bindings(event.platform).DOCUMENTS ?? null;
	if (!bucket) throw error(503, 'Logo storage is not configured.');
	const object = await bucket.get(key);
	if (!object) throw error(404, 'Not found.');

	const headers: Record<string, string> = {
		'Content-Type': LOGO_TYPES[ext],
		'Cache-Control': 'public, max-age=31536000, immutable',
		ETag: `"${hash}"`,
		'X-Content-Type-Options': 'nosniff',
		'Cross-Origin-Resource-Policy': 'cross-origin'
	};
	// An SVG opened directly (not through <img>) must not run or fetch anything.
	if (ext === 'svg') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
	if (event.request.headers.get('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers });
	return new Response(await r2Bytes(object), { headers });
};
