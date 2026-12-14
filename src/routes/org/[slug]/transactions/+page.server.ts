import { redirect } from '@sveltejs/kit';
import { requireMember, shellContext } from '#lib/server/auth.ts';
import { filteredLedgerPage } from '#lib/server/ledger.ts';
import { listViewer } from '#lib/server/list_data.ts';
import { parseListFilters } from '#lib/server/list_filters.ts';
import { actionForm, ignoreOffsettingTransactions, listIgnorableTransactions, requireOrg, restoreOffsetGroup } from '#lib/server/txns.ts';
import { localized } from './[id]/errors';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	const selection = parseListFilters(event.url.searchParams);
	const result = await filteredLedgerPage(ctx.db, ctx.org.id, selection, listViewer(ctx));
	const canApprove = ctx.can('ApproveTransactions');
	const ignorableTxns = canApprove ? await listIgnorableTransactions(ctx) : [];
	const offsetParam = event.url.searchParams.get('offset');
	const offsetNotice = offsetParam === 'ignored' || offsetParam === 'restored' ? offsetParam : null;
	return {
		shell: await shellContext(ctx),
		canImport: ctx.can('ImportStatements'),
		canDocument: ctx.can('DocumentTransactions'),
		canApprove,
		ignorableTxns,
		offsetNotice,
		...result
	};
};

export const actions: Actions = {
	ignoreOffset: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const ids = form.getAll('transaction_id').map((v) => Number(String(v)));
		const reason = String(form.get('reason') ?? '');
		const failed = await localized(async () => {
			await ignoreOffsettingTransactions(ctx, ids, reason);
		});
		if (failed) return failed;
		redirect(303, `/org/${ctx.org.slug}/transactions?offset=ignored`);
	},
	restoreOffset: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const groupId = Number(String(form.get('group_id') ?? ''));
		const failed = await localized(async () => {
			await restoreOffsetGroup(ctx, groupId);
		});
		if (failed) return failed;
		redirect(303, `/org/${ctx.org.slug}/transactions?offset=restored`);
	}
};
