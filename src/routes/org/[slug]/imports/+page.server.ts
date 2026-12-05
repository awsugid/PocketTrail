import type { Actions, PageServerLoad } from './$types';

import { createImport, importsPageData } from '#lib/server/imports.ts';
import { actionForm, requireOrg, txnShell } from '#lib/server/txns.ts';
import { qAll } from '#lib/server/db.ts';

// Import landing: batched history plus the staging form. Both the page and the
// action require ImportStatements; the pocket list is scoped to this org.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ImportStatements');
	const page = await importsPageData(ctx);
	const pocketIds = await qAll<{ id: number; pocket_id: number }>(
		ctx.db,
		'SELECT id, pocket_id FROM import_batches WHERE org_id=?1',
		[ctx.org.id]
	);
	const pocketById = new Map(page.pockets.map((pocket) => [pocket.id, pocket.name]));
	const batchPocket = new Map(pocketIds.map((row) => [row.id, row.pocket_id]));
	return {
		shell: await txnShell(ctx),
		...page,
		batches: page.batches.map((batch) => ({
			...batch,
			pocketName: pocketById.get(batchPocket.get(batch.id) ?? -1) ?? '—'
		})),
		msg: event.url.searchParams.get('msg') ?? ''
	};
};

export const actions: Actions = {
	default: async (event) => {
		const ctx = await requireOrg(event, event.params.slug, 'ImportStatements');
		const form = await actionForm(event, ctx.session);
		return createImport(ctx, form);
	}
};
