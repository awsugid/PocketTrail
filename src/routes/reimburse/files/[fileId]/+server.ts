// Streams a claim file (receipt or transfer proof) from the private DOCUMENTS
// bucket. Authorization is per file through `authorizeClaimFile` (claimant and
// owning-organization members get every file of the claim, pool reviewers only
// the live receipt of a pooled claim); everything else is the same 404 as a
// missing file. Images and PDFs open inline; nothing is ever cached or sniffed.

import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { CLAIM_RECEIPT_CONTENT_TYPES } from '#lib/claims.ts';
import { r2Bytes } from '#lib/d1.ts';
import { bindings, requireLogin } from '#lib/server/auth.ts';
import { authorizeClaimFile } from '#lib/server/claims/access.ts';

export const GET: RequestHandler = async (event) => {
	const login = await requireLogin(event);
	const raw = event.params.fileId;
	if (!/^\d{1,12}$/.test(raw)) throw error(404, 'File not found.');
	const found = await authorizeClaimFile(login.db, login.user.id, Number(raw));
	if (!found) throw error(404, 'File not found.');
	const bucket = bindings(event.platform).DOCUMENTS ?? null;
	if (!bucket) throw error(503, 'Private document storage unavailable.');
	const object = await bucket.get(found.file.r2_key);
	if (!object) throw error(404, 'File not found.');
	const allowed = (CLAIM_RECEIPT_CONTENT_TYPES as readonly string[]).includes(found.file.content_type);
	const filename = [...found.file.filename].filter((c) => /[A-Za-z0-9._\- ]/.test(c)).slice(0, 160).join('') || 'receipt';
	const download = event.url.searchParams.get('download') === '1' || !allowed;
	return new Response(await r2Bytes(object), {
		headers: {
			'Content-Type': allowed ? found.file.content_type : 'application/octet-stream',
			'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "frame-ancestors 'none'"
		}
	});
};
