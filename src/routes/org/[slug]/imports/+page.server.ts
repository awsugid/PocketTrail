import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import * as m from '#lib/paraglide/messages.js';
import { parseStatement } from '#lib/server/parser.ts';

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
		// What a person can get wrong is refused here, in their language and beside the field;
		// createImport keeps the same checks as the last line of defence.
		const file = form.get('file');
		if (form.getAll('file').length !== 1 || !(file instanceof File) || file.size === 0) return fail(400, { message: m.import_error_file(), field: 'file' });
		if (file.size > 10 * 1024 * 1024) return fail(400, { message: m.import_error_file_size(), field: 'file' });
		const text = String(form.get('statement_text') ?? '');
		if (text.trim() === '') return fail(400, { message: m.import_error_text(), field: 'statement_text' });
		try {
			parseStatement(text);
		} catch {
			return fail(400, { message: m.import_error_unrecognized(), field: 'statement_text' });
		}
		const pocketId = Number(String(form.get('pocket_id') ?? ''));
		if (!(await qAll<{ id: number }>(ctx.db, 'SELECT id FROM pockets WHERE org_id=?1 AND id=?2', [ctx.org.id, pocketId])).length) return fail(400, { message: m.import_error_pocket(), field: 'pocket_id' });
		return createImport(ctx, form);
	}
};
