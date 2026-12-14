// Project transaction pool & auto-allocation engine (amends ADR 0013).
//
// Organizers can link bank transactions to a project pool and enter target
// amounts (`expected_minor`) on each project purpose. When the unallocated
// pool total equals the remaining purpose total for a direction (or when
// unambiguous 1:1 exact-amount matches exist), PocketTrail previews and
// commits standard `allocations` rows inside a CAS-guarded D1 batch.
// Existing per-transaction approval (ADR 0001) and separation of duties
// (ADR 0002) remain untouched.
import { error } from '@sveltejs/kit';
import { qAll, qOne, nowMs } from '../db';
import { committedBy } from '../audit';
import { randomHex } from '../tokens';
import type { TxnCtx } from '../txns';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { isoAt } from '#lib/fmt.ts';
import { counterpartyDisplay, type CounterpartyDisplay } from '../ledger';
import { me, requirePermission } from '../purposes/shared';

export type PoolDirection = 'income' | 'expense';
export type AutoAllocateMode = 'reconcile' | 'exact';

export interface PoolTxnInput {
	transactionId: number;
	counterparty: string;
	date: string;
	availableMinor: number;
}

export interface PoolPurposeInput {
	purposeId: number;
	name: string;
	neededMinor: number;
}

export interface PlannedAllocation {
	transactionId: number;
	counterparty: string;
	date: string;
	purposeId: number;
	purposeName: string;
	amountMinor: number;
	matchKind: 'exact' | 'pooled';
}

export interface DirectionPlan {
	kind: PoolDirection;
	poolRemainingMinor: number;
	purposeRemainingMinor: number;
	/** poolRemainingMinor minus purposeRemainingMinor. Zero means balanced. */
	gapMinor: number;
	canReconcileAll: boolean;
	canMatchExact: boolean;
	exactPlan: PlannedAllocation[];
	reconcilePlan: PlannedAllocation[];
}

/**
 * Pure, deterministic planner for one direction (`income` or `expense`).
 *
 * Step 1: Unambiguous 1:1 exact matches (same positive amount, appearing once
 *         on both the remaining transaction side and the remaining purpose side,
 *         or paired in deterministic order when multiple ties exist during full
 *         reconciliation).
 * Step 2: When `sum(txns) === sum(purposes)` and `> 0`, distribute all remaining
 *         pooled transaction amounts across remaining purposes in deterministic
 *         FIFO order (date asc, transactionId asc; purposeId asc).
 */
export function planProjectAllocations(
	kind: PoolDirection,
	txns: readonly PoolTxnInput[],
	purposes: readonly PoolPurposeInput[]
): DirectionPlan {
	const remTxns = txns
		.filter((t) => t.availableMinor > 0)
		.map((t) => ({ ...t, rem: t.availableMinor }))
		.sort((a, b) => a.date.localeCompare(b.date) || a.transactionId - b.transactionId);
	const remPurposes = purposes
		.filter((p) => p.neededMinor > 0)
		.map((p) => ({ ...p, rem: p.neededMinor }))
		.sort((a, b) => a.purposeId - b.purposeId);

	const poolRemainingMinor = remTxns.reduce((s, t) => s + t.rem, 0);
	const purposeRemainingMinor = remPurposes.reduce((s, p) => s + p.rem, 0);
	const gapMinor = poolRemainingMinor - purposeRemainingMinor;

	// Count frequencies by amount to find unambiguous 1:1 exact matches.
	const txnByAmount = new Map<number, number[]>();
	const purposeByAmount = new Map<number, number[]>();
	for (let i = 0; i < remTxns.length; i += 1) {
		const amt = remTxns[i]!.rem;
		const list = txnByAmount.get(amt) ?? [];
		list.push(i);
		txnByAmount.set(amt, list);
	}
	for (let i = 0; i < remPurposes.length; i += 1) {
		const amt = remPurposes[i]!.rem;
		const list = purposeByAmount.get(amt) ?? [];
		list.push(i);
		purposeByAmount.set(amt, list);
	}

	const exactPlan: PlannedAllocation[] = [];
	for (const [amt, tIdxs] of txnByAmount) {
		const pIdxs = purposeByAmount.get(amt);
		if (tIdxs.length === 1 && pIdxs && pIdxs.length === 1) {
			const t = remTxns[tIdxs[0]!]!;
			const p = remPurposes[pIdxs[0]!]!;
			exactPlan.push({
				transactionId: t.transactionId,
				counterparty: t.counterparty,
				date: t.date,
				purposeId: p.purposeId,
				purposeName: p.name,
				amountMinor: amt,
				matchKind: 'exact'
			});
		}
	}
	exactPlan.sort((a, b) => a.date.localeCompare(b.date) || a.transactionId - b.transactionId || a.purposeId - b.purposeId);

	const canReconcileAll = poolRemainingMinor > 0 && poolRemainingMinor === purposeRemainingMinor;
	const reconcilePlan: PlannedAllocation[] = [];

	if (canReconcileAll) {
		// Copy mutable remainders for full reconciliation.
		const tWork = remTxns.map((t) => ({ ...t }));
		const pWork = remPurposes.map((p) => ({ ...p }));

		// Pass 1: pair every exact amount match first (deterministic order).
		for (const t of tWork) {
			if (t.rem <= 0) continue;
			const exactPurpose = pWork.find((p) => p.rem === t.rem);
			if (exactPurpose) {
				reconcilePlan.push({
					transactionId: t.transactionId,
					counterparty: t.counterparty,
					date: t.date,
					purposeId: exactPurpose.purposeId,
					purposeName: exactPurpose.name,
					amountMinor: t.rem,
					matchKind: 'exact'
				});
				exactPurpose.rem = 0;
				t.rem = 0;
			}
		}

		// Pass 2: greedily distribute remaining pooled transactions across remaining purposes.
		let ti = 0;
		let pi = 0;
		while (ti < tWork.length && pi < pWork.length) {
			const t = tWork[ti]!;
			const p = pWork[pi]!;
			if (t.rem <= 0) { ti += 1; continue; }
			if (p.rem <= 0) { pi += 1; continue; }
			const slice = Math.min(t.rem, p.rem);
			reconcilePlan.push({
				transactionId: t.transactionId,
				counterparty: t.counterparty,
				date: t.date,
				purposeId: p.purposeId,
				purposeName: p.name,
				amountMinor: slice,
				matchKind: 'pooled'
			});
			t.rem -= slice;
			p.rem -= slice;
			if (t.rem === 0) ti += 1;
			if (p.rem === 0) pi += 1;
		}
	}

	return {
		kind,
		poolRemainingMinor,
		purposeRemainingMinor,
		gapMinor,
		canReconcileAll,
		canMatchExact: exactPlan.length > 0,
		exactPlan,
		reconcilePlan
	};
}

// ------------------------------------------------------------------ queries

export interface ProjectLinkedTransaction {
	transactionId: number;
	date: string;
	time: string;
	counterparty: string;
	counterpartyDisplay: CounterpartyDisplay;
	pocketName: string;
	kind: PoolDirection;
	/** Bank magnitude (positive minor units). */
	bankMagnitudeMinor: number;
	/** Amount linked into this project's pool (0 if only directly allocated). */
	pooledMinor: number;
	/** Amount already allocated to purposes in this project. */
	allocatedInProjectMinor: number;
	/** Remaining pooled amount not yet allocated to this project's purposes. */
	unallocatedPoolMinor: number;
	/** True when linked via `project_transactions` (can be unlinked). */
	inPool: boolean;
}

export interface LinkableTransactionOption {
	transactionId: number;
	date: string;
	counterparty: string;
	counterpartyDisplay: CounterpartyDisplay;
	pocketName: string;
	kind: PoolDirection;
	bankMagnitudeMinor: number;
	availableMinor: number;
}

export interface ProjectPoolSummary {
	transactions: ProjectLinkedTransaction[];
	income: DirectionPlan;
	expense: DirectionPlan;
	/** Total bank money linked or allocated to this project per direction. */
	bankIncomeMinor: number;
	bankExpenseMinor: number;
	/** Total target (expected, else recorded) purpose amounts per direction. */
	targetIncomeMinor: number;
	targetExpenseMinor: number;
}

async function ensureProject(ctx: TxnCtx, projectId: number): Promise<{ id: number; name: string }> {
	const row = await qOne<{ id: number; name: string }>(ctx.db, 'SELECT id, name FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, ctx.org.id]);
	if (!row) throw error(404, 'Project not found.');
	return row;
}

/** Loads linked/allocated project transactions and reconciliation plans for both directions. */
export async function projectPoolSummary(ctx: TxnCtx, projectId: number): Promise<ProjectPoolSummary> {
	requirePermission(ctx, 'ViewTransactions');
	await ensureProject(ctx, projectId);

	const txnRows = await qAll<{
		transaction_id: number;
		date: string;
		time: string;
		counterparty: string;
		pocket_name: string;
		amount_minor: number;
		pooled_minor: number;
		alloc_in_project_minor: number;
		alloc_total_minor: number;
		in_pool: number;
	}>(
		ctx.db,
		`WITH involved AS (
			SELECT transaction_id FROM project_transactions WHERE org_id = ?1 AND project_id = ?2
			UNION
			SELECT a.transaction_id FROM allocations a
			JOIN purposes p ON p.id = a.purpose_id
			WHERE a.org_id = ?1 AND p.project_id = ?2
		)
		SELECT t.id AS transaction_id,
		       t.txn_date AS date,
		       COALESCE(t.txn_time, '') AS time,
		       t.counterparty,
		       COALESCE(pk.name, '') AS pocket_name,
		       t.amount_minor,
		       COALESCE(pt.amount_minor, 0) AS pooled_minor,
		       COALESCE((SELECT SUM(a.amount_minor) FROM allocations a JOIN purposes p ON p.id = a.purpose_id WHERE a.transaction_id = t.id AND p.project_id = ?2), 0) AS alloc_in_project_minor,
		       COALESCE((SELECT SUM(a.amount_minor) FROM allocations a WHERE a.transaction_id = t.id), 0) AS alloc_total_minor,
		       CASE WHEN pt.id IS NOT NULL THEN 1 ELSE 0 END AS in_pool
		FROM involved i
		JOIN transactions t ON t.id = i.transaction_id AND t.org_id = ?1
		LEFT JOIN pockets pk ON pk.id = t.pocket_id
		LEFT JOIN project_transactions pt ON pt.org_id = ?1 AND pt.project_id = ?2 AND pt.transaction_id = t.id
		ORDER BY t.txn_date DESC, t.txn_time DESC, t.id DESC`,
		[ctx.org.id, projectId]
	);

	const transactions: ProjectLinkedTransaction[] = txnRows.map((r) => {
		const kind: PoolDirection = r.amount_minor > 0 ? 'income' : 'expense';
		const bankMagnitudeMinor = Math.abs(r.amount_minor);
		// Available for auto-allocation is capped by both the pooled amount (minus what's
		// already allocated inside this project) and the transaction's total unallocated bank balance.
		const unallocatedBank = Math.max(0, bankMagnitudeMinor - r.alloc_total_minor);
		const unallocatedPoolMinor = r.in_pool
			? Math.min(unallocatedBank, Math.max(0, r.pooled_minor - r.alloc_in_project_minor))
			: 0;
		return {
			transactionId: r.transaction_id,
			date: r.date,
			time: r.time,
			counterparty: r.counterparty,
			counterpartyDisplay: counterpartyDisplay(r.counterparty),
			pocketName: r.pocket_name,
			kind,
			bankMagnitudeMinor,
			pooledMinor: r.pooled_minor,
			allocatedInProjectMinor: r.alloc_in_project_minor,
			unallocatedPoolMinor,
			inPool: r.in_pool === 1
		};
	});

	const purposeRows = await qAll<{
		id: number;
		name: string;
		kind: PoolDirection;
		expected_minor: number | null;
		recorded_minor: number;
	}>(
		ctx.db,
		`SELECT p.id, p.name, p.kind, p.expected_minor, COALESCE(SUM(a.amount_minor), 0) AS recorded_minor
		 FROM purposes p
		 LEFT JOIN allocations a ON a.purpose_id = p.id
		 WHERE p.org_id = ?1 AND p.project_id = ?2
		 GROUP BY p.id
		 ORDER BY p.id ASC`,
		[ctx.org.id, projectId]
	);

	const planFor = (kind: PoolDirection): DirectionPlan => {
		const poolTxns: PoolTxnInput[] = transactions
			.filter((t) => t.kind === kind && t.unallocatedPoolMinor > 0)
			.map((t) => ({
				transactionId: t.transactionId,
				counterparty: t.counterpartyDisplay.name,
				date: t.date,
				availableMinor: t.unallocatedPoolMinor
			}));
		const poolPurposes: PoolPurposeInput[] = purposeRows
			.filter((p) => p.kind === kind && p.expected_minor !== null && p.expected_minor > p.recorded_minor)
			.map((p) => ({
				purposeId: p.id,
				name: p.name,
				neededMinor: (p.expected_minor as number) - p.recorded_minor
			}));
		return planProjectAllocations(kind, poolTxns, poolPurposes);
	};

	const bankTotal = (kind: PoolDirection) =>
		transactions
			.filter((t) => t.kind === kind)
			.reduce((sum, t) => sum + Math.max(t.pooledMinor, t.allocatedInProjectMinor), 0);

	const targetTotal = (kind: PoolDirection) =>
		purposeRows
			.filter((p) => p.kind === kind)
			.reduce((sum, p) => sum + (p.expected_minor !== null ? Math.max(p.expected_minor, p.recorded_minor) : p.recorded_minor), 0);

	return {
		transactions,
		income: planFor('income'),
		expense: planFor('expense'),
		bankIncomeMinor: bankTotal('income'),
		bankExpenseMinor: bankTotal('expense'),
		targetIncomeMinor: targetTotal('income'),
		targetExpenseMinor: targetTotal('expense')
	};
}

/** Recent org transactions that still have unallocated & unpooled balance available to link. */
export async function listLinkableTransactions(ctx: TxnCtx, projectId: number): Promise<LinkableTransactionOption[]> {
	requirePermission(ctx, 'ViewTransactions');
	const rows = await qAll<{
		id: number;
		date: string;
		counterparty: string;
		pocket_name: string;
		amount_minor: number;
		alloc_total_minor: number;
		pooled_other_minor: number;
		already_in_this: number;
	}>(
		ctx.db,
		`SELECT t.id, t.txn_date AS date, t.counterparty, COALESCE(pk.name, '') AS pocket_name, t.amount_minor,
		        COALESCE((SELECT SUM(a.amount_minor) FROM allocations a WHERE a.transaction_id = t.id), 0) AS alloc_total_minor,
		        COALESCE((SELECT SUM(pt.amount_minor) FROM project_transactions pt WHERE pt.org_id = t.org_id AND pt.transaction_id = t.id AND pt.project_id <> ?2), 0) AS pooled_other_minor,
		        EXISTS(SELECT 1 FROM project_transactions pt WHERE pt.org_id = t.org_id AND pt.transaction_id = t.id AND pt.project_id = ?2) AS already_in_this
		 FROM transactions t
		 LEFT JOIN pockets pk ON pk.id = t.pocket_id
		 WHERE t.org_id = ?1 AND t.amount_minor <> 0 AND t.offset_group_id IS NULL
		 ORDER BY t.txn_date DESC, t.txn_time DESC, t.id DESC
		 LIMIT 200`,
		[ctx.org.id, projectId]
	);
	const out: LinkableTransactionOption[] = [];
	for (const r of rows) {
		if (r.already_in_this) continue;
		const mag = Math.abs(r.amount_minor);
		const availableMinor = mag - r.alloc_total_minor - r.pooled_other_minor;
		if (availableMinor <= 0) continue;
		out.push({
			transactionId: r.id,
			date: r.date,
			counterparty: r.counterparty,
			counterpartyDisplay: counterpartyDisplay(r.counterparty),
			pocketName: r.pocket_name,
			kind: r.amount_minor > 0 ? 'income' : 'expense',
			bankMagnitudeMinor: mag,
			availableMinor
		});
	}
	return out;
}

/** Returns projects whose pool contains this transaction (for displaying on transaction detail). */
export async function transactionProjectPools(
	ctx: TxnCtx,
	transactionId: number
): Promise<Array<{ projectId: number; projectName: string; amountMinor: number }>> {
	const rows = await qAll<{ project_id: number; name: string; amount_minor: number }>(
		ctx.db,
		`SELECT pt.project_id, pr.name, pt.amount_minor
		 FROM project_transactions pt
		 JOIN projects pr ON pr.id = pt.project_id AND pr.org_id = pt.org_id
		 WHERE pt.org_id = ?1 AND pt.transaction_id = ?2
		 ORDER BY pr.name COLLATE NOCASE`,
		[ctx.org.id, transactionId]
	);
	return rows.map((r) => ({ projectId: r.project_id, projectName: r.name, amountMinor: r.amount_minor }));
}

// ------------------------------------------------------------------ writes

/** Links a bank transaction (full remaining amount or an explicit slice) into a project pool. */
export async function linkProjectTransaction(
	ctx: TxnCtx,
	projectId: number,
	transactionId: number,
	amountMinor: number | null = null
): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	requirePermission(ctx, 'DocumentTransactions');
	await ensureProject(ctx, projectId);

	const txn = await qOne<{
		id: number;
		amount_minor: number;
		offset_group_id: number | null;
		alloc_external_minor: number;
		pooled_other_minor: number;
	}>(
		ctx.db,
		`SELECT t.id, t.amount_minor, t.offset_group_id,
		        COALESCE((SELECT SUM(a.amount_minor) FROM allocations a LEFT JOIN purposes p ON p.id = a.purpose_id WHERE a.transaction_id = t.id AND (p.project_id IS NULL OR p.project_id <> ?3)), 0) AS alloc_external_minor,
		        COALESCE((SELECT SUM(pt.amount_minor) FROM project_transactions pt WHERE pt.org_id = t.org_id AND pt.transaction_id = t.id AND pt.project_id <> ?3), 0) AS pooled_other_minor
		 FROM transactions t
		 WHERE t.id = ?1 AND t.org_id = ?2`,
		[transactionId, ctx.org.id, projectId]
	);
	if (!txn) throw error(404, 'Transaction not found.');
	if (txn.offset_group_id !== null) throw error(400, 'This transaction is ignored as an offsetting transfer. Restore the pair first.');
	const mag = Math.abs(txn.amount_minor);
	if (mag <= 0) throw error(400, 'The bank amount cannot be linked.');
	const maxAllowed = mag - txn.alloc_external_minor - txn.pooled_other_minor;
	if (maxAllowed <= 0) throw error(400, 'This transaction is already fully allocated or linked to another project.');
	const chosen = amountMinor === null ? maxAllowed : amountMinor;
	if (!Number.isSafeInteger(chosen) || chosen <= 0) throw error(400, 'Amount must be a positive IDR figure.');
	if (chosen > maxAllowed) throw error(400, 'Amount exceeds the remaining unallocated balance of this transaction.');

	const now = nowMs();
	await ctx.db.batch([
		ctx.db
			.prepare(
				`INSERT INTO project_transactions (org_id, project_id, transaction_id, amount_minor, added_by_membership_id, created_at)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
				 ON CONFLICT(org_id, project_id, transaction_id) DO UPDATE SET amount_minor = excluded.amount_minor`
			)
			.bind(ctx.org.id, projectId, transactionId, chosen, me(ctx).id, now),
		committedBy(ctx, 'project.txn_linked', `project:${projectId} txn:${transactionId}`)
	]);
}

/** Removes a transaction from a project pool (never deletes existing committed allocations). */
export async function unlinkProjectTransaction(ctx: TxnCtx, projectId: number, transactionId: number): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	requirePermission(ctx, 'DocumentTransactions');
	await ensureProject(ctx, projectId);
	await ctx.db.batch([
		ctx.db
			.prepare('DELETE FROM project_transactions WHERE org_id = ?1 AND project_id = ?2 AND transaction_id = ?3')
			.bind(ctx.org.id, projectId, transactionId),
		committedBy(ctx, 'project.txn_unlinked', `project:${projectId} txn:${transactionId}`)
	]);
}

export interface AutoAllocateResult {
	kind: PoolDirection;
	mode: AutoAllocateMode;
	allocationsCreated: number;
	transactionsUpdated: number;
	totalAllocatedMinor: number;
	appliedAt: string;
}

/**
 * Commits planned auto-allocations for one direction (`income` or `expense`) inside a
 * single CAS-guarded D1 batch. Any concurrent edit to a touched transaction aborts the
 * whole batch and returns 409.
 */
export async function applyProjectAutoAllocation(
	ctx: TxnCtx,
	projectId: number,
	kind: PoolDirection,
	mode: AutoAllocateMode = 'reconcile'
): Promise<AutoAllocateResult> {
	requirePermission(ctx, 'ManageProjects');
	requirePermission(ctx, 'DocumentTransactions');
	await ensureProject(ctx, projectId);

	const summary = await projectPoolSummary(ctx, projectId);
	const plan = kind === 'income' ? summary.income : summary.expense;
	const items = mode === 'exact' ? plan.exactPlan : plan.reconcilePlan;
	if (mode === 'reconcile' && !plan.canReconcileAll) {
		throw error(400, 'Bank transactions and purposes totals must match before auto-allocating the pool.');
	}
	if (items.length === 0) {
		throw error(400, 'Nothing to auto-allocate.');
	}

	// Group planned rows by transaction and load each transaction's live revision.
	const byTxn = new Map<number, PlannedAllocation[]>();
	for (const item of items) {
		const list = byTxn.get(item.transactionId) ?? [];
		list.push(item);
		byTxn.set(item.transactionId, list);
	}
	const txnIds = [...byTxn.keys()];
	const txnMeta = new Map<number, { revision: number; status: string; responsibleId: number | null }>();
	for (const id of txnIds) {
		const row = await qOne<{ revision: number; status: string; responsible_membership_id: number | null }>(
			ctx.db,
			'SELECT revision, status, responsible_membership_id FROM transactions WHERE id = ?1 AND org_id = ?2',
			[id, ctx.org.id]
		);
		if (!row) throw error(409, 'A linked transaction no longer exists. Reload and try again.');
		txnMeta.set(id, {
			revision: row.revision,
			status: row.status,
			responsibleId: row.responsible_membership_id
		});
	}

	const now = nowMs();
	const token = randomHex(24);
	const actor = me(ctx);
	const statements: D1PreparedStatement[] = [];

	for (const [txnId, rows] of byTxn) {
		const meta = txnMeta.get(txnId)!;
		// 1. Optimistic CAS bump on transaction.
		statements.push(
			ctx.db
				.prepare('UPDATE transactions SET updated_at = ?1, revision = revision + 1, mutation_token = ?2 WHERE id = ?3 AND org_id = ?4 AND revision = ?5')
				.bind(now, token, txnId, ctx.org.id, meta.revision)
		);
		// 2. Abort whole D1 batch if CAS failed (amount_minor=0 trips CHECK(amount_minor > 0)).
		const firstPurposeId = rows[0]!.purposeId;
		statements.push(
			ctx.db
				.prepare(
					'INSERT INTO allocations(org_id,purpose_id,transaction_id,amount_minor,created_at) SELECT ?1,?2,?3,0,?4 WHERE NOT EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND org_id=?1 AND mutation_token=?5)'
				)
				.bind(ctx.org.id, firstPurposeId, txnId, now, token)
		);
		// 3. Upsert each planned allocation (adds onto existing allocation if already partially allocated).
		for (const item of rows) {
			statements.push(
				ctx.db
					.prepare(
						`INSERT INTO allocations(org_id,purpose_id,transaction_id,amount_minor,responsible_membership_id,created_at)
						 SELECT ?1,?2,?3,?4,NULL,?5
						 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND org_id=?1 AND mutation_token=?6)
						 ON CONFLICT(purpose_id, transaction_id) DO UPDATE SET amount_minor = amount_minor + excluded.amount_minor`
					)
					.bind(ctx.org.id, item.purposeId, txnId, item.amountMinor, now, token)
			);
		}
		// 4. Preserve responsible history and write a transaction_audit entry.
		if (meta.responsibleId !== null) {
			statements.push(
				ctx.db
					.prepare(
						'INSERT OR IGNORE INTO responsible_history(transaction_id,membership_id,since) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?1 AND org_id=?4 AND mutation_token=?5)'
					)
					.bind(txnId, meta.responsibleId, now, ctx.org.id, token)
			);
		}
		statements.push(
			ctx.db
				.prepare(
					`INSERT INTO transaction_audit(org_id,transaction_id,actor_membership_id,action,previous_status,new_status,details,created_at,actor_type,client_id)
					 SELECT ?1,?2,?3,'allocations_updated',?4,?4,?5,?6,?8,?9
					 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?2 AND org_id=?1 AND mutation_token=?7)`
				)
				.bind(
					ctx.org.id,
					txnId,
					actor.id,
					meta.status,
					JSON.stringify({
						justification: `Auto-allocated from project #${projectId}`,
						auto_allocated_project_id: projectId,
						mode,
						added: rows.map((r) => ({ purpose_id: r.purposeId, label: r.purposeName, amount_minor: r.amountMinor, match_kind: r.matchKind }))
					}),
					now,
					token,
					ctx.delegation ? 'AI' : 'human',
					ctx.delegation?.clientId ?? null
				)
		);
	}

	statements.push(committedBy(ctx, 'project.auto_allocated', `project:${projectId}`));

	try {
		await ctx.db.batch(statements);
	} catch (cause) {
		const msg = cause instanceof Error ? cause.message : String(cause);
		if (/CHECK constraint failed/i.test(msg)) {
			throw error(409, 'A linked transaction changed while auto-allocating. Reload and try again.');
		}
		throw cause;
	}

	const totalAllocatedMinor = items.reduce((s, item) => s + item.amountMinor, 0);
	return {
		kind,
		mode,
		allocationsCreated: items.length,
		transactionsUpdated: txnIds.length,
		totalAllocatedMinor,
		appliedAt: isoAt(now)
	};
}
