// Paired zero-sum offsetting transfers (ADR 0016).
// Allows authorized reviewers (ApproveTransactions) to ignore test transfers,
// mistransfers + reversals, or internal bounces only as a balanced group whose
// signed amounts sum to 0, while preserving raw bank rows and audit history.
import { error } from '@sveltejs/kit';
import type { D1Database, D1PreparedStatement } from '#lib/d1.ts';
import { isoAt } from '#lib/fmt.ts';
import { committedBy } from '../audit';
import { nowMs, qAll, qOne } from '../db';
import { counterpartyDisplay, type CounterpartyDisplay } from '../ledger';
import type { Permission } from '../permissions';
import { randomHex } from '../tokens';
import { me, permissionLabel, type TxnCtx } from './context';
import { byteLen } from './forms';

export interface OffsetPartnerView {
	id: number;
	date: string;
	counterpartyDisplay: CounterpartyDisplay;
	amountMinor: number;
}

export interface OffsetGroupView {
	groupId: number;
	reason: string;
	createdAt: string;
	createdByName: string;
	partners: OffsetPartnerView[];
}

export interface IgnorableTransactionOption {
	transactionId: number;
	date: string;
	counterparty: string;
	counterpartyDisplay: CounterpartyDisplay;
	pocketName: string;
	amountMinor: number;
}

const REQUIRED_PERMISSION: Permission = 'ApproveTransactions';

function requireApprove(ctx: TxnCtx): void {
	if (!ctx.can(REQUIRED_PERMISSION)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(REQUIRED_PERMISSION)}”.`);
	}
}

/** Reads the offset group and partner transactions for an ignored transaction, or null. */
export async function offsetGroupForTransaction(
	db: D1Database,
	orgId: number,
	txnId: number
): Promise<OffsetGroupView | null> {
	const group = await qOne<{
		id: number;
		reason: string;
		created_at: number;
		creator_name: string;
	}>(
		db,
		`SELECT g.id, g.reason, g.created_at, u.name AS creator_name
		 FROM transactions t
		 JOIN transaction_offset_groups g ON g.id = t.offset_group_id AND g.org_id = t.org_id
		 JOIN memberships m ON m.id = g.created_by_membership_id
		 JOIN users u ON u.id = m.user_id
		 WHERE t.id = ?1 AND t.org_id = ?2`,
		[txnId, orgId]
	);
	if (!group) return null;
	const rows = await qAll<{ id: number; txn_date: string; counterparty: string; amount_minor: number }>(
		db,
		`SELECT id, txn_date, counterparty, amount_minor
		 FROM transactions
		 WHERE org_id = ?1 AND offset_group_id = ?2 AND id <> ?3
		 ORDER BY txn_date DESC, id DESC`,
		[orgId, group.id, txnId]
	);
	return {
		groupId: group.id,
		reason: group.reason,
		createdAt: isoAt(group.created_at),
		createdByName: group.creator_name,
		partners: rows.map((r) => ({
			id: r.id,
			date: r.txn_date,
			counterpartyDisplay: counterpartyDisplay(r.counterparty),
			amountMinor: r.amount_minor
		}))
	};
}

/** Recent unallocated, unpooled, non-approved, non-ignored transactions eligible for zero-sum pairing. */
export async function listIgnorableTransactions(ctx: Pick<TxnCtx, 'db' | 'can'> & { org: { id: number } }): Promise<IgnorableTransactionOption[]> {
	if (!ctx.can(REQUIRED_PERMISSION)) return [];
	const rows = await qAll<{
		id: number;
		txn_date: string;
		counterparty: string;
		pocket_name: string;
		amount_minor: number;
	}>(
		ctx.db,
		`SELECT t.id, t.txn_date, t.counterparty, COALESCE(pk.name, '') AS pocket_name, t.amount_minor
		 FROM transactions t
		 LEFT JOIN pockets pk ON pk.id = t.pocket_id AND pk.org_id = t.org_id
		 WHERE t.org_id = ?1
		   AND t.offset_group_id IS NULL
		   AND t.status <> 'approved'
		   AND t.amount_minor <> 0
		   AND NOT EXISTS (SELECT 1 FROM allocations a WHERE a.transaction_id = t.id)
		   AND NOT EXISTS (SELECT 1 FROM project_transactions pt WHERE pt.org_id = t.org_id AND pt.transaction_id = t.id)
		 ORDER BY t.txn_date DESC, COALESCE(t.txn_time, '') DESC, t.id DESC
		 LIMIT 200`,
		[ctx.org.id]
	);
	return rows.map((r) => ({
		transactionId: r.id,
		date: r.txn_date,
		counterparty: r.counterparty,
		counterpartyDisplay: counterpartyDisplay(r.counterparty),
		pocketName: r.pocket_name,
		amountMinor: r.amount_minor
	}));
}

/**
 * Ignores two or more transactions in the same organization as a zero-sum offsetting group.
 * Enforces `SUM(amount_minor) === 0`, at least one positive and one negative entry, and clean
 * unallocated/unpooled/non-approved state via a CAS-guarded batch.
 */
export async function ignoreOffsettingTransactions(
	ctx: TxnCtx,
	rawIds: readonly number[],
	rawReason: string
): Promise<number> {
	requireApprove(ctx);
	const reason = (rawReason ?? '').trim();
	if (reason === '' || byteLen(reason) > 2000) {
		throw error(400, 'Supply a reason of up to 2,000 characters.');
	}
	const ids = [...new Set(rawIds.filter((n) => Number.isSafeInteger(n) && n > 0))];
	if (ids.length < 2) {
		throw error(400, 'Select at least two transactions that cancel each other out.');
	}
	if (ids.length > 50) {
		throw error(400, 'At most 50 transactions can be ignored in one group.');
	}

	const placeholders = ids.map((_, i) => `?${i + 2}`).join(',');
	const rows = await qAll<{
		id: number;
		amount_minor: number;
		status: string;
		offset_group_id: number | null;
		revision: number;
		alloc_count: number;
		pool_count: number;
	}>(
		ctx.db,
		`SELECT t.id, t.amount_minor, t.status, t.offset_group_id, t.revision,
		        (SELECT COUNT(*) FROM allocations a WHERE a.transaction_id = t.id) AS alloc_count,
		        (SELECT COUNT(*) FROM project_transactions pt WHERE pt.org_id = t.org_id AND pt.transaction_id = t.id) AS pool_count
		 FROM transactions t
		 WHERE t.org_id = ?1 AND t.id IN (${placeholders})`,
		[ctx.org.id, ...ids]
	);
	if (rows.length !== ids.length) {
		throw error(404, 'Transaction not found.');
	}
	for (const r of rows) {
		if (r.offset_group_id !== null) throw error(400, 'One of the selected transactions is already ignored.');
		if (r.status === 'approved') throw error(400, 'Approved transactions cannot be ignored.');
		if (r.alloc_count > 0 || r.pool_count > 0) {
			throw error(400, 'Remove purpose allocations and project links before ignoring these transactions.');
		}
	}
	const hasIn = rows.some((r) => r.amount_minor > 0);
	const hasOut = rows.some((r) => r.amount_minor < 0);
	const sum = rows.reduce((s, r) => s + r.amount_minor, 0);
	if (!hasIn || !hasOut || sum !== 0) {
		throw error(400, 'Selected transactions must cancel out to Rp 0 (income and expense must match).');
	}

	const mine = me(ctx);
	const now = nowMs();
	const token = randomHex(24);
	const inserted = await ctx.db
		.prepare('INSERT INTO transaction_offset_groups (org_id, reason, created_by_membership_id, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING id')
		.bind(ctx.org.id, reason, mine.id, now)
		.first<{ id: number }>();
	const groupId = Number(inserted?.id ?? 0);
	if (!(groupId > 0)) {
		throw error(500, 'Could not record offset group.');
	}

	const updates: D1PreparedStatement[] = rows.map((r) =>
		ctx.db
			.prepare(
				`UPDATE transactions
				 SET offset_group_id = ?1, revision = revision + 1, mutation_token = ?2, updated_at = ?3
				 WHERE id = ?4 AND org_id = ?5 AND offset_group_id IS NULL AND status <> 'approved' AND revision = ?6
				   AND NOT EXISTS (SELECT 1 FROM allocations WHERE transaction_id = ?4)
				   AND NOT EXISTS (SELECT 1 FROM project_transactions WHERE org_id = ?5 AND transaction_id = ?4)`
			)
			.bind(groupId, token, now, r.id, ctx.org.id, r.revision)
	);
	await ctx.db.batch(updates);

	const claimed = await qAll<{ id: number }>(
		ctx.db,
		'SELECT id FROM transactions WHERE org_id = ?1 AND offset_group_id = ?2 AND mutation_token = ?3',
		[ctx.org.id, groupId, token]
	);
	if (claimed.length !== rows.length) {
		await ctx.db.batch([
			ctx.db.prepare('UPDATE transactions SET offset_group_id = NULL WHERE org_id = ?1 AND offset_group_id = ?2').bind(ctx.org.id, groupId),
			ctx.db.prepare('DELETE FROM transaction_offset_groups WHERE org_id = ?1 AND id = ?2').bind(ctx.org.id, groupId)
		]);
		throw error(409, 'One of the transactions changed. Reload and try again.');
	}

	const actorType = ctx.delegation ? 'AI' : 'human';
	const clientId = ctx.delegation?.clientId ?? null;
	const sortedIds = rows.map((r) => r.id).sort((a, b) => a - b);
	const details = JSON.stringify({ groupId, reason, transactionIds: sortedIds });
	const followUp: D1PreparedStatement[] = [];
	for (const r of rows) {
		followUp.push(
			ctx.db
				.prepare(
					'INSERT INTO transaction_audit (org_id, transaction_id, actor_membership_id, action, previous_status, new_status, details, created_at, actor_type, client_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)'
				)
				.bind(ctx.org.id, r.id, mine.id, 'offset_ignored', r.status, r.status, details, now, actorType, clientId),
			ctx.db
				.prepare("UPDATE notification_outbox SET cancelled_at = ?1 WHERE org_id = ?2 AND cancelled_at IS NULL AND transaction_id = ?3")
				.bind(now, ctx.org.id, r.id)
		);
	}
	followUp.push(
		ctx.db
			.prepare("UPDATE notification_outbox SET cancelled_at = ?1 WHERE org_id = ?2 AND cancelled_at IS NULL AND kind = 'digest'")
			.bind(now, ctx.org.id),
		committedBy(ctx, 'transaction.offset_ignored', `offset:${groupId}`)
	);
	await ctx.db.batch(followUp);
	return groupId;
}

/** Restores an entire offsetting group back to the active ledger atomically. */
export async function restoreOffsetGroup(ctx: TxnCtx, groupId: number): Promise<void> {
	requireApprove(ctx);
	const group = await qOne<{ id: number; reason: string }>(
		ctx.db,
		'SELECT id, reason FROM transaction_offset_groups WHERE id = ?1 AND org_id = ?2',
		[groupId, ctx.org.id]
	);
	if (!group) throw error(404, 'Offset group not found.');
	const members = await qAll<{ id: number; status: string }>(
		ctx.db,
		'SELECT id, status FROM transactions WHERE org_id = ?1 AND offset_group_id = ?2 ORDER BY id',
		[ctx.org.id, groupId]
	);
	const mine = me(ctx);
	const now = nowMs();
	const token = randomHex(24);
	const actorType = ctx.delegation ? 'AI' : 'human';
	const clientId = ctx.delegation?.clientId ?? null;
	const details = JSON.stringify({ groupId, reason: group.reason, transactionIds: members.map((m) => m.id) });

	const statements: D1PreparedStatement[] = [
		ctx.db
			.prepare('UPDATE transactions SET offset_group_id = NULL, revision = revision + 1, mutation_token = ?1, updated_at = ?2 WHERE org_id = ?3 AND offset_group_id = ?4')
			.bind(token, now, ctx.org.id, groupId),
		ctx.db.prepare('DELETE FROM transaction_offset_groups WHERE id = ?1 AND org_id = ?2').bind(groupId, ctx.org.id),
		committedBy(ctx, 'transaction.offset_restored', `offset:${groupId}`)
	];
	for (const m of members) {
		statements.push(
			ctx.db
				.prepare(
					'INSERT INTO transaction_audit (org_id, transaction_id, actor_membership_id, action, previous_status, new_status, details, created_at, actor_type, client_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)'
				)
				.bind(ctx.org.id, m.id, mine.id, 'offset_restored', m.status, m.status, details, now, actorType, clientId)
		);
	}
	await ctx.db.batch(statements);
}
