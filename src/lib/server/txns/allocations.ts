// Purpose allocations: the allocation editor save, including purpose creation and responsibility history.
import { error } from '@sveltejs/kit';
import type { Permission } from '../permissions';
import { exec, nowMs, qOne } from '../db';
import { randomHex } from '../tokens';
import { activeMem } from '../rows';
import { createPurposeRow, enqueuePurposeNotices, purposeById, purposeNoticeRecipients, purposeResponsibles, purposesOfKind } from '../purposes';
import { effectiveResponsibles, purposeKindOf, validateAllocations } from '#lib/purposes.ts';
import { markdownToPlain } from '#lib/markdown.ts';
import { parseRupiah, rupiahInput } from '#lib/fmt.ts';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { me, permissionLabel } from './context';
import type { TxnCtx } from './context';
import { byteLen, formInt, formStr, formStrings } from './forms';
import { auditEventStatement, auditStatement, commitMutation, destination, requireRevision } from './mutation';
import { loadFull } from './queries';

/** The rejection for a responsibility change without a justification. The web route recognises this
 * exact text and answers it in the reader's language, beside the field; MCP keeps the English. */
export const JUSTIFICATION_REQUIRED = 'A justification is required whenever responsibility changes.';

export interface AllocationDraftRow {
	purposeId: number;
	amountMinor: number;
	override: number | null;
}

/** Removes purposes this request created but never allocated (any failure
 * path); a purpose with allocations is never touched. */
async function cleanupCreatedPurposes(db: import('#lib/d1.ts').D1Database, ids: readonly number[]): Promise<void> {
	for (const id of ids) {
		await exec(db, 'DELETE FROM purposes WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM allocations WHERE purpose_id = ?1)', [id]);
	}
}

/** POST ?/allocations. Draft partial allocations are allowed (the remainder
 * stays visible); overallocation is rejected. Effective responsibility is
 * the allocation override, else the purpose's own members, else the
 * transaction's; a reassignment requires a justification, and explicit
 * overrides survive a whole-transaction responsible change untouched. */
export async function saveAllocations(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const required: Permission = 'DocumentTransactions';
	if (!ctx.can(required)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(required)}”.`);
	}
	const loaded = await loadFull(ctx.db, ctx.org.id, txnId);
	if (!loaded) throw error(404, 'Transaction not found.');
	const { t, allocations: oldAllocations } = loaded;
	if (t.offset_group_id !== null) throw error(409, 'This transaction is ignored as an offsetting transfer. Restore the pair first.');
	requireRevision(form, t);
	const kind = purposeKindOf(t.amount_minor);
	const magnitude = Math.abs(t.amount_minor);
	if (!(magnitude > 0)) throw error(400, 'The bank amount cannot be allocated.');
	const responsible = formInt(form, 'responsible_member_id');
	if (responsible !== null && activeMem(ctx.memberRows, responsible) === null) {
		throw error(400, 'The inherited responsible member must be an active member of this organization.');
	}

	// ------------------------------------------------------------ parse rows
	const refs = formStrings(form, 'alloc_purpose[]');
	const amounts = formStrings(form, 'alloc_amount[]');
	const members = formStrings(form, 'alloc_member[]');
	const allocProjects = formStrings(form, 'alloc_project[]');
	if (allocProjects.length > 0 && allocProjects.length !== refs.length) {
		throw error(400, 'purpose rows are malformed');
	}
	const quickPurpose = formStr(form, 'quick_purpose').trim();
	const quickProject = formStr(form, 'quick_project_id').trim();
	const quickDescription = formStr(form, 'quick_notes').trim();
	const quickInvoice = formStr(form, 'quick_invoice').trim();
	if (quickInvoice) {
		let url: URL;
		try { url = new URL(quickInvoice); } catch { throw error(400, 'Enter a valid invoice URL.'); }
		if (!['https:', 'http:'].includes(url.protocol) || byteLen(quickInvoice) > 2000) throw error(400, 'Invoice URL must be an HTTP or HTTPS URL of at most 2,000 characters.');
	}
	const quickNotes = [quickDescription, quickInvoice ? `Invoice URL: ${quickInvoice}` : ''].filter(Boolean).join('\n\n');
	if (byteLen(quickNotes) > 16000) throw error(400, 'Notes are limited to 16,000 characters.');
	if (quickPurpose || quickNotes) {
		if (refs.length || oldAllocations.length) throw error(400, 'Quick purpose is only available for an unallocated transaction.');
		if (!quickPurpose) throw error(400, 'Enter a purpose name.');
		refs.push(quickPurpose);
		amounts.push(rupiahInput(magnitude));
		members.push('');
		allocProjects.push(quickProject);
	}
	if (refs.length !== amounts.length || refs.length !== members.length) {
		throw error(400, 'purpose rows are malformed');
	}
	if (refs.length > 100) throw error(400, 'At most 100 purposes can be allocated on one transaction.');
	const catalogue = await purposesOfKind(ctx.db, ctx.org.id, kind);
	const catalogueLower = new Set(catalogue.map((p) => p.name.toLowerCase()));
	const newRowNames: string[] = [];
	interface DraftRow {
		purposeId: number | null;
		newName: string | null;
		projectId: number | null;
		amountMinor: number;
		override: number | null;
	}
	const drafts: DraftRow[] = [];
	for (let i = 0; i < refs.length; i += 1) {
		const ref = (refs[i] ?? '').trim();
		const amountRaw = (amounts[i] ?? '').trim();
		if (ref === '' && amountRaw === '') continue; // untouched default row
		if (ref === '') throw error(400, `purpose row ${i + 1} has an empty purpose`);
		const parsedAmount = parseRupiah(amountRaw);
		if (parsedAmount === null || parsedAmount <= 0) {
			throw error(400, `purpose row ${i + 1} amount must be a positive IDR magnitude`);
		}
		const member = (members[i] ?? '').trim();
		let override: number | null = null;
		if (member !== '') {
			if (!/^-?[0-9]{1,18}$/.test(member)) throw error(400, 'purpose row has an invalid member');
			override = Number(member);
			if (activeMem(ctx.memberRows, override) === null) {
				throw error(400, 'A purpose row override must be an active member of this organization.');
			}
		}
		if (/^[0-9]{1,15}$/.test(ref)) {
			const purpose = await purposeById(ctx.db, ctx.org.id, Number(ref));
			if (purpose === null || purpose.kind !== kind) {
				throw error(400, `purpose row ${i + 1} references a purpose of the wrong direction`);
			}
			drafts.push({ purposeId: purpose.id, newName: null, projectId: null, amountMinor: parsedAmount, override });
		} else {
			// A picked suggestion posts as the purpose name; a typed new name
			// creates the purpose. An existing name of this kind resolves to it.
			const name = (ref.startsWith('new:') ? ref.slice(4) : ref).trim();
			if (name === '' || byteLen(name) > 300) throw error(400, `purpose row ${i + 1} has an invalid new purpose name`);
			const existing = catalogue.find((p) => p.name.toLowerCase() === name.toLowerCase());
			if (existing) {
				drafts.push({ purposeId: existing.id, newName: null, projectId: null, amountMinor: parsedAmount, override });
			} else {
				if (newRowNames.some((candidate) => candidate.toLowerCase() === name.toLowerCase())) {
					throw error(400, `purpose row ${i + 1} repeats the new purpose “${name}”`);
				}
				const rawProject = (allocProjects[i] ?? '').trim();
				let projectId: number | null = null;
				if (rawProject !== '') {
					if (!ctx.can('ManageProjects')) {
						throw error(403, `Access denied: your role does not include “${permissionLabel('ManageProjects')}”.`);
					}
					if (!/^[0-9]{1,15}$/.test(rawProject) || Number(rawProject) <= 0) {
						throw error(400, 'Choose a project of this organization.');
					}
					projectId = Number(rawProject);
					if (!(await qOne(ctx.db, 'SELECT 1 FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, ctx.org.id]))) {
						throw error(400, 'Choose a project of this organization.');
					}
				}
				newRowNames.push(name);
				drafts.push({ purposeId: null, newName: name, projectId, amountMinor: parsedAmount, override });
			}
		}
	}
	const invalidDrafts = validateAllocations(
		magnitude,
		drafts.map((row) => ({ purposeId: row.purposeId ?? -1, amountMinor: row.amountMinor, responsibleMembershipId: row.override }))
	);
	if (invalidDrafts !== null) throw error(400, invalidDrafts);

	// ------------------------------------------------- diff + responsibility
	// The diff runs BEFORE any write, keyed by purpose id or new-name, so a
	// rejected save (missing justification, malformed rows) creates nothing.
	interface KeyedRow {
		key: string;
		purposeId: number | null;
		newName: string | null;
		projectId: number | null;
		amountMinor: number;
		override: number | null;
	}
	const keyedDrafts: KeyedRow[] = drafts.map((row) => ({
		key: row.purposeId !== null ? `p${row.purposeId}` : `n:${row.newName!.toLowerCase()}`,
		purposeId: row.purposeId,
		newName: row.newName,
		projectId: row.projectId,
		amountMinor: row.amountMinor,
		override: row.override
	}));
	const oldByPurpose = new Map(oldAllocations.map((a) => [a.purpose_id, a]));
	const oldByKey = new Map<string, (typeof oldAllocations)[number]>(oldAllocations.map((a) => [`p${a.purpose_id}`, a]));
	const nextByKey = new Map<string, KeyedRow>(keyedDrafts.map((r) => [r.key, r]));
	const involvedIds = [...oldByPurpose.keys()];
	const purposeResponsibleMap = new Map<number, number[]>();
	for (const id of involvedIds) purposeResponsibleMap.set(id, await purposeResponsibles(ctx.db, id));
	const effectiveOf = (override: number | null, purposeId: number | null, txnResponsible: number | null) =>
		effectiveResponsibles(override, purposeId === null ? [] : (purposeResponsibleMap.get(purposeId) ?? []), txnResponsible);
	let structureChanged = responsible !== t.responsible_membership_id;
	let responsibilityChanged = structureChanged;
	const changedPurposeIds = new Set<number>();
	const responsibilityDeltaKeys = new Map<string, number[]>(); // key → added members
	for (const key of new Set([...oldByKey.keys(), ...nextByKey.keys()])) {
		const before = oldByKey.get(key);
		const after = nextByKey.get(key);
		const rowChanged =
			before === undefined ||
			after === undefined ||
			before.amount_minor !== after.amountMinor ||
			before.responsible_membership_id !== after.override;
		if (rowChanged) {
			if (after?.purposeId !== null && after?.purposeId !== undefined) changedPurposeIds.add(after.purposeId);
			if (before !== undefined) changedPurposeIds.add(before.purpose_id);
			structureChanged = true;
		}
		const beforeIds = before ? effectiveOf(before.responsible_membership_id, before.purpose_id, t.responsible_membership_id) : [];
		const afterIds = after ? effectiveOf(after.override, after.purposeId, responsible) : [];
		const added = afterIds.filter((mid) => !beforeIds.includes(mid));
		if (added.length > 0 || beforeIds.some((mid) => !afterIds.includes(mid))) {
			responsibilityChanged = true;
			if (added.length > 0) responsibilityDeltaKeys.set(key, added);
		}
	}
	const justification = formStr(form, 'justification').trim();
	if (byteLen(justification) > 4000) throw error(400, 'Justification must be at most 4,000 characters.');
	if (responsibilityChanged && justification === '') {
		throw error(400, JUSTIFICATION_REQUIRED);
	}
	if (!structureChanged) return destination(ctx, txnId, 'Allocations unchanged');

	// ------------------------------------------------------- create purposes
	// Guarded against concurrent creators: a lost name race rejects the save.
	if (keyedDrafts.some((row) => row.purposeId === null) && !ctx.can('ManagePurposes')) {
		throw error(403, `Access denied: creating a new purpose requires “${permissionLabel('ManagePurposes')}”. Choose an existing purpose.`);
	}
	const createdPurposeIds: number[] = [];
	const createdWithProjects: Array<{ id: number; projectId: number }> = [];
	const keyToId = new Map<string, number>();
	for (const row of keyedDrafts) {
		if (row.purposeId !== null) {
			keyToId.set(row.key, row.purposeId);
			continue;
		}
		const created = await createPurposeRow(ctx.db, ctx.org.id, row.newName!, kind, me(ctx).id, row.projectId);
		if (created === null) {
			await cleanupCreatedPurposes(ctx.db, createdPurposeIds);
			throw error(400, `A purpose named “${row.newName}” already exists — choose it from the list.`);
		}
		createdPurposeIds.push(created);
		if (row.projectId !== null) createdWithProjects.push({ id: created, projectId: row.projectId });
		keyToId.set(row.key, created);
	}
	const nextRows: AllocationDraftRow[] = keyedDrafts.map((row) => ({
		purposeId: keyToId.get(row.key) as number,
		amountMinor: row.amountMinor,
		override: row.override
	}));
	const finalInvalid = validateAllocations(
		magnitude,
		nextRows.map((row) => ({ purposeId: row.purposeId, amountMinor: row.amountMinor, responsibleMembershipId: row.override }))
	);
	if (finalInvalid !== null) {
		await cleanupCreatedPurposes(ctx.db, createdPurposeIds);
		throw error(400, finalInvalid);
	}

	let quickUpdate: { id: number; revision: number; notes: string; status: string; before: string } | null = null;
	if (quickNotes && quickPurpose) {
		const id = nextRows[0]?.purposeId;
		const purpose = id === undefined ? null : await purposeById(ctx.db, ctx.org.id, id);
		if (!purpose) { await cleanupCreatedPurposes(ctx.db, createdPurposeIds); throw error(409, 'Purpose no longer exists.'); }
		const notes = [purpose.notes.trim(), quickNotes].filter(Boolean).join('\n\n');
		if (byteLen(notes) > 16000) { await cleanupCreatedPurposes(ctx.db, createdPurposeIds); throw error(400, 'Combined purpose notes exceed 16,000 characters.'); }
		quickUpdate = { id: purpose.id, revision: purpose.revision, notes, status: purpose.status, before: purpose.notes };
	}

	// ------------------------------------------------------------- commit
	const now = nowMs();
	const token = randomHex(24);
	const nameLookup = new Map<number, string>();
	for (const p of await purposesOfKind(ctx.db, ctx.org.id, kind)) nameLookup.set(p.id, p.name);
	const purposeNameOf = (purposeId: number): string => nameLookup.get(purposeId) ?? `purpose ${purposeId}`;
	interface AllocSnapRow {
		purpose_name: string;
		amount_minor: number;
		responsible_membership_id: number | null;
	}
	const allocSnapshot = (txnResponsible: number | null, rows: readonly AllocSnapRow[]) => ({
		explanation: t.explanation,
		responsible_member_id: txnResponsible,
		evidence_unavailable_reason: t.evidence_unavailable_reason,
		purposes: rows.map((row) => ({
			label: row.purpose_name,
			amount_minor: row.amount_minor,
			responsible_membership_id: row.responsible_membership_id
		}))
	});
	const afterSnapRows: AllocSnapRow[] = nextRows.map((row) => ({
		purpose_name: purposeNameOf(row.purposeId),
		amount_minor: row.amountMinor,
		responsible_membership_id: row.override
	}));

	const statements: D1PreparedStatement[] = [
		ctx.db
			.prepare(
				'UPDATE transactions SET responsible_membership_id=?1,updated_at=?2,revision=revision+1,mutation_token=?3 WHERE id=?4 AND org_id=?5 AND revision=?6'
			)
			.bind(responsible, now, token, txnId, ctx.org.id, t.revision),
		ctx.db
			.prepare('DELETE FROM allocations WHERE transaction_id=?1 AND EXISTS(SELECT 1 FROM transactions WHERE id=?1 AND mutation_token=?2)')
			.bind(txnId, token)
	];
	for (const row of nextRows) {
		statements.push(
			ctx.db
					.prepare(
							'INSERT INTO allocations(org_id,purpose_id,transaction_id,amount_minor,responsible_membership_id,created_at) SELECT ?1,?2,?3,?4,?5,?6 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?7)'
					)
					.bind(ctx.org.id, row.purposeId, txnId, row.amountMinor, row.override, now, token)
		);
	}
	if (quickUpdate) {
		const p = quickUpdate;
		statements.push(ctx.db.prepare(`UPDATE purposes SET notes=?1, status=CASE WHEN kind='expense' THEN 'pending' ELSE status END, approved_by_membership_id=CASE WHEN kind='expense' THEN NULL ELSE approved_by_membership_id END, approved_at=CASE WHEN kind='expense' THEN NULL ELSE approved_at END, approval_note=CASE WHEN kind='expense' THEN '' ELSE approval_note END, updated_at=?2, revision=revision+1, mutation_token=?3 WHERE id=?4 AND org_id=?5 AND revision=?6 AND EXISTS(SELECT 1 FROM transactions WHERE id=?7 AND mutation_token=?3)`).bind(p.notes, now, token, p.id, ctx.org.id, p.revision, txnId));
		statements.push(ctx.db.prepare("INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) SELECT ?1,?2,?3,'notes_updated',?4,?5,?6,?7 WHERE EXISTS(SELECT 1 FROM purposes WHERE id=?2 AND mutation_token=?8)").bind(ctx.org.id, p.id, me(ctx).id, p.status, kind === 'expense' ? 'pending' : p.status, JSON.stringify({before: markdownToPlain(p.before), after: markdownToPlain(p.notes)}), now, token));
		// Abort the entire D1 batch if the purpose changed since it was read.
		statements.push(ctx.db.prepare('INSERT INTO allocations(org_id,purpose_id,transaction_id,amount_minor,created_at) SELECT ?1,?2,?3,0,?4 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?5) AND NOT EXISTS(SELECT 1 FROM purposes WHERE id=?2 AND mutation_token=?5)').bind(ctx.org.id, p.id, txnId, now, token));
	}
	// Reassignment must not launder self-approval: record the union of old and
	// new responsible ids (inherited and override) as transaction history.
	const historyIds = new Set<number>([...(responsible !== null ? [responsible] : []), ...(t.responsible_membership_id !== null ? [t.responsible_membership_id] : [])]);
	for (const allocation of oldAllocations) if (allocation.responsible_membership_id !== null) historyIds.add(allocation.responsible_membership_id);
	for (const row of nextRows) if (row.override !== null) historyIds.add(row.override);
	for (const memberId of historyIds) {
		statements.push(
			ctx.db
				.prepare('INSERT OR IGNORE INTO responsible_history(transaction_id,membership_id,since) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?1 AND mutation_token=?4)')
					.bind(txnId, memberId, now, token)
		);
	}
	// Substantive allocation changes reopen the affected expense purposes.
	const reopenList = [...changedPurposeIds]
		.map((id) => ({ id, previous: oldByPurpose.get(id)?.purpose_status ?? 'pending' }))
		.filter((entry) => ['approved', 'submitted', 'changes_requested'].includes(entry.previous));
	for (const entry of reopenList) {
		statements.push(
			ctx.db
				.prepare(
						"UPDATE purposes SET status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note='',updated_at=?1,revision=revision+1 WHERE id=?2 AND kind='expense' AND status IN ('approved','submitted','changes_requested') AND EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?4)"
					)
					.bind(now, entry.id, txnId, token),
			ctx.db
				.prepare(
						"INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) SELECT ?1,?2,?3,'reopened',?4,'pending',?5,?6 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?7 AND mutation_token=?8)"
					)
					.bind(ctx.org.id, entry.id, me(ctx).id, entry.previous, JSON.stringify({ via: 'allocation change' }), now, txnId, token)
		);
	}
	for (const entry of createdWithProjects) {
		statements.push(
			ctx.db
				.prepare(
					'INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) SELECT ?1,?2,?3,?4,NULL,NULL,?5,?6 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?7 AND org_id=?1 AND mutation_token=?8)'
				)
				.bind(ctx.org.id, entry.id, me(ctx).id, 'project_changed', JSON.stringify({ before: null, after: entry.projectId }), now, txnId, token),
			ctx.db
				.prepare(
					"INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) SELECT ?1,?2,?3,?4,'committed',?5,?8,?9,?10 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?6 AND org_id=?2 AND mutation_token=?7)"
				)
				.bind(
					ctx.delegation ? null : ctx.user.id,
					ctx.org.id,
					'project.purpose_moved',
					`purpose:${entry.id}`,
					now,
					txnId,
					token,
					ctx.delegation ? 'AI' : 'human',
					ctx.delegation ? ctx.user.id : null,
					ctx.delegation?.clientId ?? null
				)
		);
	}
	statements.push(
		auditStatement(
				ctx,
				t,
				'allocations_updated',
				t.status,
				{
					before: allocSnapshot(t.responsible_membership_id, oldAllocations),
					after: allocSnapshot(responsible, afterSnapRows),
					justification
				},
				token
			),
		auditEventStatement(ctx, txnId, 'transaction.allocations_updated', token)
	);
	const won = await commitMutation(ctx, txnId, token, statements).catch(async (cause) => {
		await cleanupCreatedPurposes(ctx.db, createdPurposeIds);
		throw cause;
	});
	if (!won) {
		await cleanupCreatedPurposes(ctx.db, createdPurposeIds);
		throw error(409, 'This transaction changed while you were editing it. Reload and review the latest allocations.');
	}

	// ------------------------------------------------------- notifications
	if (responsibilityChanged) {
		for (const [key, added] of responsibilityDeltaKeys) {
			const purposeId = keyToId.get(key);
			if (purposeId === undefined) continue;
			const recipients = purposeNoticeRecipients(ctx.memberRows, ctx.roleRows, ctx.user.id, added, justification);
			if (recipients.length > 0) await enqueuePurposeNotices(ctx.db, ctx.org, purposeId, recipients, 'assignment');
		}
		await ctx.deliverMail?.();
	}
	return destination(ctx, txnId, 'Allocations saved');
}
