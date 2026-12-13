import { isHttpError } from '@sveltejs/kit';
import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import * as m from '#lib/paraglide/messages.js';

import { confirmImport, importBatchPage } from '#lib/server/imports.ts';
import { qAll, qOne } from '#lib/server/db.ts';
import { fmtMoney } from '#lib/fmt.ts';
import { actionForm, numericPathId, requireOrg, txnShell } from '#lib/server/txns.ts';

// One staged batch: preview before committing, then a result view. The id is
// looked up with the org id, so a batch from another organization is missing.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ImportStatements');
	const id = numericPathId(event.params.id);
	const [shell, page, batch] = await Promise.all([
		txnShell(ctx),
		importBatchPage(ctx, id),
		qOne<{ pocket_id: number }>(ctx.db, 'SELECT pocket_id FROM import_batches WHERE org_id=?1 AND id=?2', [ctx.org.id, id])
	]);
	const manualRows = batch && ctx.can('ViewTransactions')
		? await qAll<{ id: number; txn_date: string; counterparty: string; amount_minor: number }>(
			ctx.db,
			`SELECT t.id,t.txn_date,t.counterparty,t.amount_minor FROM transactions t
			 WHERE t.org_id=?1 AND t.pocket_id=?2 AND t.suppressed=0
			 AND NOT EXISTS (SELECT 1 FROM import_items i WHERE i.transaction_id=t.id)`,
			[ctx.org.id, batch.pocket_id]
		)
		: [];
	const possibleManualMatches = page.preview ? page.items.flatMap((item, itemIndex) => {
		if (item.status !== 'imported' || item.amountMinor === null || !item.date) return [];
		const day = Date.parse(`${item.date}T00:00:00Z`);
		if (!Number.isFinite(day)) return [];
		return manualRows
			.filter((manual) => {
				if (manual.amount_minor !== item.amountMinor) return false;
				const manualDay = Date.parse(`${manual.txn_date}T00:00:00Z`);
				return Number.isFinite(manualDay) && Math.abs(manualDay - day) <= 86_400_000;
			})
			.map((manual) => ({
				key: `${itemIndex}:${manual.id}`,
				counterparty: item.counterparty,
				itemDate: item.date,
				amountLabel: item.amountLabel,
				manualCounterparty: manual.counterparty,
				manualDate: manual.txn_date,
				manualAmountLabel: fmtMoney(manual.amount_minor),
				transactionId: manual.id
			}));
	}) : [];
	return { shell, ...page, possibleManualMatches };
};

export const actions: Actions = {
	confirm: async (event) => {
		const ctx = await requireOrg(event, event.params.slug, 'ImportStatements');
		await actionForm(event, ctx.session);
		try {
			return await confirmImport(ctx, numericPathId(event.params.id));
		} catch (cause) {
			// A batch that cannot be confirmed (incomplete staging, no active pocket owner, warnings)
			// is explained in the reader's language; nothing was committed.
			if (isHttpError(cause) && cause.status === 409) return fail(409, { message: m.import_error_confirm_blocked() });
			throw cause;
		}
	}
};
