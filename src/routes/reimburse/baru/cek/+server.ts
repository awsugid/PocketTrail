// The "Mungkin dobel" preview while the claimant fills in the form: the browser
// sends the receipt's SHA-256 (computed locally, the file is not uploaded) with
// the amount and date. Read-only and signed-in only; answers flags, never claim ids.

import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { parseClaimAmount } from '#lib/claim_form.ts';
import { requireLogin } from '#lib/server/auth.ts';
import { previewDuplicates } from '#lib/server/claims/dupes.ts';

export const GET: RequestHandler = async (event) => {
	const login = await requireLogin(event);
	const params = event.url.searchParams;
	const sha256 = (params.get('sha256') ?? '').toLowerCase();
	const amountMinor = parseClaimAmount(params.get('amount') ?? '') ?? 0;
	const purchaseDate = params.get('date') ?? '';
	const exclude = Number(params.get('exclude') ?? '0');
	if (sha256 !== '' && !/^[0-9a-f]{64}$/.test(sha256)) throw error(400, 'Bad receipt hash.');
	const flags = await previewDuplicates(login.db, {
		claimantUserId: login.user.id,
		sha256,
		amountMinor,
		purchaseDate: /^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) ? purchaseDate : '',
		excludeClaimId: Number.isSafeInteger(exclude) && exclude > 0 ? exclude : undefined
	});
	return json(flags, { headers: { 'cache-control': 'private, no-store' } });
};
