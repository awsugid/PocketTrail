import type { TenantContext } from './auth';
import { expenseReviews } from '#lib/server/expense_reviews.ts';
import { ownActions } from '#lib/server/own_actions.ts';
import { qAll } from '#lib/server/db.ts';
import { incomeRecipients } from '#lib/domain.ts';
import { effectiveResponsibles, purposeReady } from '#lib/purposes.ts';
import { owedPurposeState } from '#lib/server/purposes.ts';

// The in-app action list: the member's own documentation tasks and in-flight imports. Expense work on
// allocated transactions is derived from purposes (Notes/evidence gates and
// purpose responsibility); the legacy explanation predicates apply only to
// income and unallocated pre-purpose records. Empty groups must not imply an
// empty ledger, and members without import permission are never pointed at
// importing.

interface TaskRow {
	id: number;
	txn_date: string;
	counterparty: string;
	pocket_name: string;
	amount_minor: number;
	explanation: string;
	evidence_unavailable_reason: string;
	status: string;
	responsible_membership_id: number | null;
	pocket_owner: number | null;
}

const OWED_SQL = `SELECT t.id, t.txn_date, t.counterparty, p.name AS pocket_name, t.amount_minor,
		t.explanation, t.evidence_unavailable_reason, t.status, t.responsible_membership_id, p.owner_membership_id AS pocket_owner,
		(EXISTS(SELECT 1 FROM documents d WHERE d.transaction_id = t.id AND d.kind = 'evidence' AND d.superseded = 0)) AS has_evidence
	FROM transactions t JOIN pockets p ON p.id = t.pocket_id AND p.org_id = t.org_id
	WHERE t.org_id = ?1 AND t.suppressed = 0
	ORDER BY t.txn_date ASC, t.id ASC`;

function isOwed(row: TaskRow & { has_evidence: number }): boolean {
	if (row.amount_minor > 0) return row.explanation.trim() === '';
	const complete = row.explanation.trim() !== '' && (row.has_evidence !== 0 || row.evidence_unavailable_reason.trim() !== '');
	if (row.status === 'approved') return false;
	if (row.status === 'changes_requested') return true;
	return !complete;
}

export async function myWork(ctx: TenantContext) {
		if (ctx.can('ExplainOwnActions')) {
			const tasks = await ownActions(ctx);
			return {
				restricted: true,
				explain: tasks.map((t) => ({ id: t.id, date: t.txn_date, counterparty: t.counterparty, pocketName: '', income: false, purposeId: undefined as number | undefined, purposeName: undefined as string | undefined, badge: 'Why did this expense happen?' })),
				review: [], ready: [], waiting: [], imports: [], canImport: false
			};
		}
	const rows = await qAll<TaskRow & { has_evidence: number }>(ctx.db, OWED_SQL, [ctx.org.id]);
	const me = ctx.memberRows.find((m) => m.user_id === ctx.user.id) ?? null;
	const myMembership = me && me.removed_at === null ? me : null;

	const purposeState = await owedPurposeState(ctx.db, ctx.org.id);
	const allocated = new Set(purposeState.allocatedTxnIds);

	// Income routing follows current membership, never stored assignments. The
	// pocket owner arrives with the transactions query: no per-row lookups.
	const incomeMine = new Set<number>();
	if (myMembership) {
		const members: Array<{ id: number; roleId: number; active: boolean }> = ctx.memberRows.map((m) => ({
			id: m.id,
			roleId: m.role_id,
			active: m.removed_at === null
		}));
		for (const row of rows) {
			if (row.amount_minor > 0 && incomeRecipients(ctx.org.income_explanation_role_id, row.pocket_owner, members).includes(myMembership.id)) {
				incomeMine.add(row.id);
			}
		}
	}

	interface Task {
		id: number;
		date: string;
		counterparty: string;
		pocketName: string;
		income: boolean;
		purposeId?: number;
		purposeName?: string;
		badge?: string;
	}
	const explain: Task[] = [];
	const seen = new Set<string>();
	const addExplain = (task: Task) => {
		const key = task.purposeId !== undefined ? `p${task.purposeId}` : `t${task.id}`;
		if (seen.has(key)) return;
		seen.add(key);
		explain.push(task);
	};

	for (const row of rows) {
		if (row.amount_minor > 0) {
			if (isOwed(row) && incomeMine.has(row.id)) {
				addExplain({ id: row.id, date: row.txn_date, counterparty: row.counterparty, pocketName: row.pocket_name, income: true });
			}
			continue;
		}
		// Purposes own documentation on allocated expenses; the legacy
		// predicates only route unallocated pre-purpose records.
		if (allocated.has(row.id)) continue;
		if (myMembership && isOwed(row) && row.responsible_membership_id === myMembership.id) {
			addExplain({ id: row.id, date: row.txn_date, counterparty: row.counterparty, pocketName: row.pocket_name, income: false });
		}
	}
	if (myMembership) {
		for (const owed of purposeState.owedPurposes) {
			if (!owed.effective.includes(myMembership.id)) continue;
			addExplain({
				id: owed.txnId,
				date: owed.txnDate,
				counterparty: owed.counterparty,
				pocketName: owed.pocketName,
				income: false,
				purposeId: owed.purposeId,
				purposeName: owed.purposeName,
				badge: owed.status === 'changes_requested' ? 'Changes requested' : 'Needs details'
			});
		}
		for (const remainder of purposeState.remainders) {
			if (remainder.responsibleId !== myMembership.id) continue;
			addExplain({
				id: remainder.txnId,
				date: remainder.txnDate,
				counterparty: remainder.counterparty,
				pocketName: remainder.pocketName,
				income: false,
				badge: 'Unallocated'
			});
		}
	}


	let imports: Array<{ id: number; filename: string; status: string }> = [];
	if (ctx.can('ImportStatements')) {
		imports = await qAll<{ id: number; filename: string; status: string }>(
			ctx.db,
			'SELECT id, filename, status FROM import_batches WHERE org_id = ?1 AND status != ?2 ORDER BY id DESC LIMIT 20',
			[ctx.org.id, 'committed']
		);
	}

	const reviews = await expenseReviews(ctx.db, ctx.org.id, myMembership ? [myMembership.id] : []);
	const ready: Array<{ id: number; counterparty: string; pocketName: string; date: string; amountMinor: number }> = [];
	const waiting: Array<{ id: number; names: string[] }> = [];
	if (myMembership) {
		const allocations = await qAll<{ txnId: number; amount: number; notes: string; evidence: number; override: number | null; members: string | null }>(ctx.db, `SELECT a.transaction_id AS txnId,a.amount_minor AS amount,p.notes,a.responsible_membership_id AS override,
		 (SELECT COUNT(*) FROM documents d WHERE d.purpose_id=p.id AND d.kind='evidence' AND d.superseded=0) AS evidence,
		 (SELECT GROUP_CONCAT(pr.membership_id) FROM purpose_responsibles pr WHERE pr.purpose_id=p.id) AS members
		 FROM allocations a JOIN purposes p ON p.id=a.purpose_id AND p.org_id=a.org_id WHERE a.org_id=?1`, [ctx.org.id]);
		const byTxn = new Map<number, typeof allocations>();
		for (const a of allocations) byTxn.set(a.txnId, [...(byTxn.get(a.txnId) ?? []), a]);
		const canDocument = ctx.can('DocumentTransactions');
		for (const row of rows) {
			if (row.amount_minor >= 0) continue;
			const review = reviews.get(row.id);
			const state = review?.state ?? '';
			const parts = byTxn.get(row.id) ?? [];
			const owners = parts.map(a => effectiveResponsibles(a.override, (a.members ?? '').split(',').filter(Boolean).map(Number), row.responsible_membership_id));
			const responsible = owners.some(ids => ids.includes(myMembership.id)) || row.responsible_membership_id === myMembership.id;
			if (['pending_review', 'no_eligible_reviewer'].includes(state)) {
				// Only the viewer's own expenses (submitted by them or theirs to document).
				if (!review!.viewerCanDecide && (responsible || review!.requestedBy?.membershipId === myMembership.id)) {
					waiting.push({ id: row.id, names: review!.eligibleReviewers.map(m => m.displayName) });
				}
				continue;
			}
			if (!canDocument || state === 'approved' || !responsible) continue;
			const complete = parts.length > 0 && parts.reduce((sum,a) => sum+a.amount,0) === Math.abs(row.amount_minor) && parts.every(a => purposeReady('expense',a.notes,a.evidence)) && owners.every(ids => ids.some(id => ctx.memberRows.some(m => m.id === id && m.removed_at === null && !m.invited)));
			if (complete) ready.push({ id: row.id, counterparty: row.counterparty, pocketName: row.pocket_name, date: row.txn_date, amountMinor: row.amount_minor });
		}
	}
	const readyIds = new Set(ready.map(t => t.id));
	const amountById = new Map(rows.map(row => [row.id, row.amount_minor]));
	// Whole-expense review queue: same eligibility projection, no second query.
	const review = myMembership && ctx.can('ApproveTransactions')
		? rows.filter(t => t.amount_minor < 0 && reviews.get(t.id)?.viewerCanDecide).map(t => ({ txnId: t.id, txnDate: t.txn_date, counterparty: t.counterparty, pocketName: t.pocket_name, amountMinor: t.amount_minor, purposeId: undefined as number | undefined, purposeName: undefined as string | undefined, review: reviews.get(t.id)! }))
		: [];
	return {
		explain: explain.filter(t => !readyIds.has(t.id)).map(t => ({ ...t, amountMinor: amountById.get(t.id) ?? null })),
		ready, waiting, review,
		imports: imports.map((batch) => ({ id: batch.id, filename: batch.filename, status: batch.status })),
		restricted: false,
		canImport: ctx.can('ImportStatements')
	};
}

/** Badge count of a computed My work result: explain + ready + review + imports. */
export function myWorkTotal(tasks: Awaited<ReturnType<typeof myWork>>): number {
 return tasks.explain.length + tasks.ready.length + tasks.review.length + tasks.imports.length;
}

/** Same visible task set as My work, plus eligible whole-expense reviews. */
export async function myWorkCount(ctx: TenantContext): Promise<number> {
 if (!ctx.can('ViewTransactions') && !ctx.can('ExplainOwnActions')) return 0;
 return myWorkTotal(await myWork(ctx));
}
