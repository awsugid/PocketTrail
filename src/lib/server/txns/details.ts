import { isIncome } from '#lib/domain.ts';
// Tag edits and documentation (explanation/evidence reason) edits.
import { error } from '@sveltejs/kit';
import { nowMs, qOne } from '../db';
import { randomHex } from '../tokens';
import { txnById } from '../rows';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { mayDocument } from './access';
import type { TxnCtx } from './context';
import { byteLen, formHas, formInt, formStr } from './forms';
import { auditEventStatement, auditStatement, commitMutation, destination, requireRevision } from './mutation';
import { loadFull } from './queries';

/** POST ?/details. Income branch rewrites notes only; expense branch updates
 * explanation, reason, responsible, and purposes behind one revision CAS. */
export async function saveTag(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const t = await txnById(ctx.db, ctx.org.id, txnId);
	if (!t) throw error(404, 'Transaction not found.');
	if (!ctx.can('DocumentTransactions')) throw error(403, 'Documentation access denied.');
	requireRevision(form, t);
	const removeId = formInt(form, 'remove_tag');
	const name = formStr(form, 'tag').trim();
	if (removeId !== null) {
		if (!Number.isSafeInteger(removeId) || removeId < 1) throw error(400, 'Invalid tag.');
	} else if (name.length < 1 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
		throw error(400, 'Enter a tag of up to 80 characters.');
	}
	const existing = removeId === null
		? await qOne<{ id: number; name: string }>(ctx.db, 'SELECT id, name FROM tags WHERE org_id=?1 AND name=?2 COLLATE NOCASE', [ctx.org.id, name])
		: await qOne<{ id: number; name: string }>(ctx.db, 'SELECT g.id, g.name FROM tags g JOIN transaction_tags tt ON tt.tag_id=g.id AND tt.org_id=g.org_id WHERE g.org_id=?1 AND g.id=?2 AND tt.transaction_id=?3', [ctx.org.id, removeId, txnId]);
	if (removeId !== null && !existing) throw error(400, 'Tag is not assigned to this transaction.');
	const token = randomHex(24);
	const guard = 'EXISTS (SELECT 1 FROM transactions WHERE id=?2 AND org_id=?1 AND mutation_token=?3)';
	const statements: D1PreparedStatement[] = [ctx.db.prepare('UPDATE transactions SET updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5').bind(nowMs(), token, txnId, ctx.org.id, t.revision)];
	if (removeId === null) {
		statements.push(ctx.db.prepare(`INSERT OR IGNORE INTO tags(org_id,name) SELECT ?1,?4 WHERE ${guard}`).bind(ctx.org.id, txnId, token, name));
		statements.push(ctx.db.prepare(`INSERT OR IGNORE INTO transaction_tags(org_id,transaction_id,tag_id) SELECT ?1,?2,id FROM tags WHERE org_id=?1 AND name=?4 COLLATE NOCASE AND ${guard}`).bind(ctx.org.id, txnId, token, name));
	} else {
		statements.push(ctx.db.prepare(`DELETE FROM transaction_tags WHERE org_id=?1 AND transaction_id=?2 AND tag_id=?4 AND ${guard}`).bind(ctx.org.id, txnId, token, removeId));
	}
	const tagName = existing?.name ?? name;
	statements.push(auditStatement(ctx, t, 'tags_updated', t.status, { [removeId === null ? 'Added tag' : 'Removed tag']: tagName }, token));
	statements.push(auditEventStatement(ctx, txnId, 'transaction.tags_updated', token));
	if (!(await commitMutation(ctx, txnId, token, statements))) throw error(409, 'Transaction changed. Reload before changing tags.');
	return destination(ctx, txnId, removeId === null ? 'Tag added' : 'Tag removed');
}

export async function saveDetails(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const loaded = await loadFull(ctx.db, ctx.org.id, txnId);
	if (!loaded) throw error(404, 'Transaction not found.');
	const { t, splits: oldSplits } = loaded;
	if (!(await mayDocument(ctx, t))) throw error(403, 'Documentation access denied.');
	requireRevision(form, t);
	const explanation = formStr(form, 'explanation').trim();

	if (isIncome(t.amount_minor)) {
		if (explanation === '' || byteLen(explanation) > 16000) {
			throw error(400, 'Supply income notes of up to 16,000 characters.');
		}
		if (
			!ctx.can('DocumentTransactions') &&
			['responsible_member_id', 'split_label[]', 'split_amount[]', 'split_member[]', 'evidence_unavailable_reason'].some((key) => formHas(form, key))
		) {
			throw error(403, 'Income recipients may add notes and attachments only.');
		}
		const token = randomHex(24);
		const update = ctx.db
			.prepare('UPDATE transactions SET explanation=?1,updated_at=?2,revision=revision+1,mutation_token=?3 WHERE id=?4 AND org_id=?5 AND revision=?6')
			.bind(explanation, nowMs(), token, txnId, ctx.org.id, t.revision);
		const won = await commitMutation(ctx, txnId, token, [
			update,
			auditStatement(ctx, t, 'income_notes_updated', t.status, { before: t.explanation, after: explanation }, token),
			auditEventStatement(ctx, txnId, 'transaction.income_notes_updated', token)
		]);
		if (!won) throw error(409, 'Transaction changed. Reload before saving income notes.');
		return destination(ctx, txnId, 'Income notes saved; no approval required');
	}

	// Expense documentation now lives on purposes (Notes, evidence,
	// responsibility, approval). The transaction records allocations only.
	if (!isIncome(t.amount_minor)) {
		throw error(400, 'Expense documentation is recorded through purpose allocations.');
	}
	throw error(400, 'Unexpected details request.');
}
