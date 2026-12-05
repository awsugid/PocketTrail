import { actionForm, activeMembers, createTransaction, requireOrg, txnShell } from '#lib/server/txns.ts';
import { nowMs, qOne } from '#lib/server/db.ts';
import { fmtTs } from '#lib/fmt.ts';
import { pocketsOf } from '#lib/server/rows.ts';
import { error, isRedirect, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

// Manual creation. The page itself needs only ledger visibility; the create
// action enforces DocumentTransactions (the same two-step gate as the Rust
// new_page/create pair).
export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const pockets = await pocketsOf(ctx.db, ctx.org.id);
	return {
		shell: await txnShell(ctx),
		pockets: pockets.map((p) => ({ id: p.id, name: p.name })),
		members: activeMembers(ctx),
		// The organizers' civil date (Jakarta), not the browser's or UTC's.
		today: fmtTs(nowMs()).slice(0, 10),
		canRecord: ctx.can('DocumentTransactions'),
		msg: event.url.searchParams.get('msg')
	};
};

export const actions: Actions = {
	default: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const direction = String(form.get('direction') ?? '');
		if (direction === 'out' && !String(form.get('responsible_member_id') ?? '').trim()) {
			throw error(400, 'Choose a responsible member for money out.');
		}
		const bankId = String(form.get('bank_id') ?? '').trim();
		if (bankId.length > 200) {
			throw error(400, 'Bank ID must be 200 characters or fewer.');
		}
		const rawPocket = String(form.get('pocket_id') ?? '').trim();
		const pocketId = /^[0-9]{1,15}$/.test(rawPocket) ? Number(rawPocket) : 0;
		if (bankId && pocketId > 0) {
			const duplicate = await qOne<{ id: number }>(
				ctx.db,
				'SELECT id FROM transactions WHERE org_id=?1 AND pocket_id=?2 AND bank_id=?3',
				[ctx.org.id, pocketId, bankId]
			);
			if (duplicate) {
				throw error(400, 'A transaction with that bank ID already exists in this pocket.');
			}
		}
		try {
			return await createTransaction(ctx, form);
		} catch (cause) {
			if (isRedirect(cause)) {
				const url = new URL(cause.location, event.url);
				const transactionId = Number(url.pathname.split('/').at(-1));
				if (Number.isSafeInteger(transactionId) && transactionId > 0 && bankId) {
					await ctx.db
						.prepare('UPDATE transactions SET bank_id=?1 WHERE org_id=?2 AND id=?3')
						.bind(bankId, ctx.org.id, transactionId)
						.run();
				}
				if (direction === 'out') {
					redirect(cause.status, `${url.pathname}?tab=allocations&msg=${encodeURIComponent('Manual entry')}`);
				}
			}
			throw cause;
		}
	}
};
