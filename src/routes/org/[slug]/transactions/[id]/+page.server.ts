import { redirect } from '@sveltejs/kit';
import { actionForm, approveExpense, requestExpenseChanges, addComment, ignoreOffsettingTransactions, listIgnorableTransactions, requireOrg, numericPathId, moveEvidence, restoreOffsetGroup, saveAllocations, saveDetails, saveTag, submitDocumentation, suppress, txnDetail, txnShell, unsuppress, uploadDocument } from '#lib/server/txns.ts';
import { qAll } from '#lib/server/db.ts';
import { flashMessage, localized } from './errors';
import { projectRefs, projectsOfPurposes } from '#lib/server/projects/links.ts';
import { transactionProjectPools } from '#lib/server/projects/reconcile.ts';
import type { Actions, PageServerLoad } from './$types';

// Per-entry authorization: the row is looked up by (id, org_id) together, so a
// transaction belonging to another organization is reported as missing rather
// than as forbidden. The active-member gate runs before the lookup; the
// permission-sensitive panels below are gated again inside each action.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug);
	const txn = await txnDetail(ctx, numericPathId(event.params.id));
	// The purpose picker groups by Proyek, and the editor tells a person up front when a change moves
	// responsibility, so it needs every candidate purpose's project and own responsible members.
	const purposeIds = [...new Set([...txn.purposes.map((p) => p.id), ...txn.allocations.map((a) => a.purposeId)])];
	const responsibleRows = purposeIds.length === 0 ? [] : await qAll<{ purpose_id: number; membership_id: number }>(
		ctx.db,
		`SELECT purpose_id, membership_id FROM purpose_responsibles WHERE purpose_id IN (${purposeIds.map((_, i) => `?${i + 1}`).join(',')}) ORDER BY membership_id`,
		purposeIds
	);
	const purposeResponsibleIds: Record<number, number[]> = {};
	for (const row of responsibleRows) (purposeResponsibleIds[row.purpose_id] ??= []).push(row.membership_id);
	const projectOfPurpose = await projectsOfPurposes(ctx, purposeIds);
	const projectPools = await transactionProjectPools(ctx, txn.id);
	const ignorableTxns = txn.can.ignoreOffset ? await listIgnorableTransactions(ctx) : [];
	const canManageProjects = ctx.can('ManageProjects');
	const projects = canManageProjects ? await projectRefs(ctx) : [];
	return {
		shell: await txnShell(ctx),
		txn,
		review: txn.review,
		projectOfPurpose,
		projectPools,
		ignorableTxns,
		projects,
		purposeResponsibleIds,
		canManageMembers: ctx.can('ManageMembers'),
		canManageRoles: ctx.can('ManageRoles'),
		canManagePurposes: ctx.can('ManagePurposes'),
		canManageProjects,
		tags: await qAll<{ id: number; name: string; assigned: number }>(ctx.db, 'SELECT g.id, g.name, EXISTS(SELECT 1 FROM transaction_tags tt WHERE tt.org_id=g.org_id AND tt.tag_id=g.id AND tt.transaction_id=?2) AS assigned FROM tags g WHERE g.org_id=?1 AND (?3=1 OR EXISTS(SELECT 1 FROM transaction_tags tt WHERE tt.org_id=g.org_id AND tt.tag_id=g.id AND tt.transaction_id=?2)) ORDER BY g.name COLLATE NOCASE', [ctx.org.id, txn.id, ctx.can('ViewTransactions') ? 1 : 0]),
		canTag: ctx.can('DocumentTransactions'),
		msg: flashMessage(event.url.searchParams.get('msg'))
	};
};

export const actions: Actions = {
	approveExpense: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		return localized(async () => approveExpense(ctx, numericPathId(event.params.id), await actionForm(event, ctx.session)));
	},
	requestExpenseChanges: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		return localized(async () => requestExpenseChanges(ctx, numericPathId(event.params.id), await actionForm(event, ctx.session)));
	},
	tag: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => saveTag(ctx, numericPathId(event.params.id), form));
	},
	details: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => saveDetails(ctx, numericPathId(event.params.id), form));
	},
submit: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => submitDocumentation(ctx, numericPathId(event.params.id), form));
	},
	allocations: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => saveAllocations(ctx, numericPathId(event.params.id), form));
	},
	comment: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => addComment(ctx, numericPathId(event.params.id), form));
	},
	suppress: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => suppress(ctx, numericPathId(event.params.id), form));
	},
	unsuppress: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => unsuppress(ctx, numericPathId(event.params.id), form));
	},
	moveEvidence: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => moveEvidence(ctx, numericPathId(event.params.id), form));
	},
	document: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(async () => uploadDocument(ctx, numericPathId(event.params.id), form));
	},
	ignoreOffset: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const ids = form.getAll('transaction_id').map((v) => Number(String(v)));
		const reason = String(form.get('reason') ?? '');
		const failed = await localized(async () => {
			await ignoreOffsettingTransactions(ctx, ids, reason);
		});
		if (failed) return failed;
		redirect(303, `/org/${ctx.org.slug}/transactions/${id}?msg=${encodeURIComponent('Offsetting transfers ignored')}`);
	},
	restoreOffset: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const groupId = Number(String(form.get('group_id') ?? ''));
		const failed = await localized(async () => {
			await restoreOffsetGroup(ctx, groupId);
		});
		if (failed) return failed;
		redirect(303, `/org/${ctx.org.slug}/transactions/${id}?msg=${encodeURIComponent('Offsetting transfers restored')}`);
	}
};
