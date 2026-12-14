// Purpose creation and notes editing.
import { error, redirect } from '@sveltejs/kit';
import { exec, nowMs, qOne } from '../db';
import { committedBy } from '../audit';
import { randomHex } from '../tokens';
import type { TxnCtx } from '../txns';
import type { PurposeKind } from '#lib/purposes.ts';
import { parseRupiah } from '#lib/fmt.ts';
import { markdownToPlain } from '#lib/markdown.ts';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { commitPurposeMutation, createPurposeRow, purposeAuditStatement } from './mutation';
import { purposeById, purposeResponsibles } from './rows';
import { byteLen, destination, formStr, me, requirePermission } from './shared';

/** POST ?/create on the purposes page. Names are unique per kind. */
export async function createPurpose(ctx: TxnCtx, form: FormData, options?: { requireExpectedAmount?: boolean }): Promise<never> {
	requirePermission(ctx, 'ManagePurposes');
	const name = formStr(form, 'name').trim();
	const kind = formStr(form, 'kind');
	if (name === '' || byteLen(name) > 300) throw error(400, 'Supply a purpose name of up to 300 characters.');
	if (kind !== 'income' && kind !== 'expense') throw error(400, 'Choose whether the purpose records income or expense.');
	const rawProject = formStr(form, 'project_id').trim();
	let projectId: number | null = null;
	if (rawProject !== '') {
		requirePermission(ctx, 'ManageProjects');
		if (!/^[0-9]{1,15}$/.test(rawProject) || Number(rawProject) <= 0) {
			throw error(400, 'Choose a project of this organization.');
		}
		projectId = Number(rawProject);
		if (!(await qOne(ctx.db, 'SELECT 1 FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, ctx.org.id]))) {
			throw error(400, 'Choose a project of this organization.');
		}
	}
	const rawExpected = formStr(form, 'expected_amount').trim();
	let expectedMinor: number | null = null;
	if (rawExpected === '') {
		if (options?.requireExpectedAmount) throw error(400, 'Expected amount must be a positive IDR figure.');
	} else {
		const parsed = parseRupiah(rawExpected);
		if (parsed === null || parsed <= 0) throw error(400, 'Expected amount must be a positive IDR figure.');
		expectedMinor = parsed;
	}
	const mine = me(ctx);
	const createdId = await createPurposeRow(ctx.db, ctx.org.id, name, kind as PurposeKind, mine.id, projectId);
	if (createdId === null) throw error(400, `A ${kind} purpose with this name already exists.`);
	// Best-effort atomic pair: a failed audit row rolls the purpose back so an
	// action never leaves an unaudited record behind.
	try {
		const now = nowMs();
		const statements: D1PreparedStatement[] = [];
		if (expectedMinor !== null) {
			statements.push(
				ctx.db
					.prepare('UPDATE purposes SET expected_minor = ?1, expected_source = ?2, expected_at = ?3 WHERE id = ?4 AND org_id = ?5')
					.bind(expectedMinor, 'manual', now, createdId, ctx.org.id)
			);
		}
		statements.push(
			ctx.db
				.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,?5,?6,?7)')
				.bind(ctx.org.id, createdId, mine.id, 'created', 'pending', JSON.stringify(expectedMinor !== null ? { expectedMinor } : {}), now)
		);
		if (projectId !== null) {
			statements.push(
				ctx.db
					.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
					.bind(ctx.org.id, createdId, mine.id, 'project_changed', JSON.stringify({ before: null, after: projectId }), now),
				committedBy(ctx, 'project.purpose_moved', `purpose:${createdId}`)
			);
		}
		await ctx.db.batch(statements);
	} catch (cause) {
		await exec(ctx.db, 'DELETE FROM purposes WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM allocations WHERE purpose_id = ?1)', [createdId]);
		throw cause;
	}
	redirect(303, `/org/${ctx.org.slug}/purposes/${createdId}?msg=${encodeURIComponent('Purpose created')}`);
}

/** POST ?/notes. Single Notes field; a substantive change reopens approval. */
export async function savePurposeNotes(ctx: TxnCtx, purposeId: number, form: FormData): Promise<never> {
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	const responsibleIds = await purposeResponsibles(ctx.db, p.id);
	const mine = me(ctx);
	if (!ctx.can('ManagePurposes') && !responsibleIds.includes(mine.id)) {
		throw error(403, 'Only a responsible member or a purpose manager can edit these Notes.');
	}
	const returnId = Number(formStr(form, 'return_transaction_id'));
 const returnToTransaction = Number.isSafeInteger(returnId) && returnId > 0 && await qOne(ctx.db, 'SELECT 1 FROM allocations WHERE org_id=?1 AND purpose_id=?2 AND transaction_id=?3', [ctx.org.id, purposeId, returnId]);
 const saved = (message: string): never => {
  if (returnToTransaction) redirect(303, `/org/${ctx.org.slug}/transactions/${returnId}?msg=${encodeURIComponent(message)}`);
  return destination(ctx, purposeId, message);
 };
 const notes = formStr(form, 'notes').trim();
	if (byteLen(notes) > 16000) throw error(400, 'Notes are limited to 16,000 characters.');
	if (notes === p.notes.trim()) return saved('Notes unchanged');
	const token = randomHex(24);
	const reopen = p.kind === 'expense' && p.status !== 'pending';
	const statements: D1PreparedStatement[] = [
		ctx.db
			.prepare(
				`UPDATE purposes SET notes=?1,${reopen ? "status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note=''," : ''}updated_at=?2,revision=revision+1,mutation_token=?3 WHERE id=?4 AND org_id=?5 AND revision=?6`
			)
			.bind(notes, nowMs(), token, p.id, ctx.org.id, p.revision),
		purposeAuditStatement(ctx, p, mine.id, 'notes_updated', reopen ? 'pending' : p.status, { before: markdownToPlain(p.notes), after: markdownToPlain(notes) }, token)
	];
	const won = await commitPurposeMutation(ctx, purposeId, token, statements);
	if (!won) throw error(409, 'This purpose changed while you were editing. Reload and review the latest Notes.');
	return saved(reopen ? 'Notes saved; the expense requires review again' : 'Notes saved');
}
