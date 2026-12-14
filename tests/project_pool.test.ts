// Project transaction pool, manual purpose amounts, and auto-allocation tests.
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import type { Permission } from '../src/lib/server/permissions';
import {
	applyProjectAutoAllocation,
	createProject,
	createProjectPurpose,
	linkProjectTransaction,
	listLinkableTransactions,
	planProjectAllocations,
	projectDetail,
	projectPoolSummary,
	transactionProjectPools,
	unlinkProjectTransaction,
	updateProjectPurposeExpected
} from '../src/lib/server/projects';
import type { TxnCtx } from '../src/lib/server/txns';

function world(granted: Permission[] = ['ViewTransactions', 'DocumentTransactions', 'ManagePurposes', 'ManageProjects'], orgId = 1) {
	const { db, sqlite } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','one@example.test','One',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'a','A',1,0),(2,'b','B',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin','[]'),(20,2,'Admin','[]')");
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'one',0),(2,2,'u1',20,'one',0)");
	run("INSERT INTO pockets (id, org_id, name, opening_balance_minor, owner_membership_id) VALUES (1,1,'Main',0,1),(2,2,'Main',0,2)");
	const ctxFor = (org: number, can: (p: Permission) => boolean): TxnCtx =>
		({
			user: { id: 'u1' }, db, env: { SECRET_SESSION_KEY: 'test-secret-test-secret-test-secret-0123' },
			org: { id: org, slug: org === 1 ? 'a' : 'b', name: 'X' },
			memberRows: [{ id: org, org_id: org, user_id: 'u1', role_id: org * 10, handle: 'one', created_at: 0, removed_at: null, invited: 0, name: 'One', email: 'one@example.test' }],
			roleRows: [], can
		}) as unknown as TxnCtx;
	const ctx = ctxFor(orgId, (p) => granted.includes(p));
	const txn = (id: number, org: number, amount: number, counterparty = `Vendor ${id}`, date = '2026-06-01') =>
		run(
			"INSERT INTO transactions (id,org_id,pocket_id,bank_id,txn_date,counterparty,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES (?1,?2,?2,?3,?4,?5,?6,?2,'pending',0,0)",
			id, org, `B${id}`, date, counterparty, amount
		);
	return { db, sqlite, run, ctx, ctxFor, txn };
}

describe('planProjectAllocations (pure planner)', () => {
	it('pairs exact 1:1 matches first and distributes pooled transfers deterministically', () => {
		const plan = planProjectAllocations(
			'expense',
			[
				{ transactionId: 10, counterparty: 'Advance A', date: '2026-06-01', availableMinor: 10_000_00 },
				{ transactionId: 11, counterparty: 'Direct Food', date: '2026-06-02', availableMinor: 5_000_00 }
			],
			[
				{ purposeId: 1, name: 'Venue', neededMinor: 6_000_00 },
				{ purposeId: 2, name: 'Food', neededMinor: 5_000_00 },
				{ purposeId: 3, name: 'Swag', neededMinor: 4_000_00 }
			]
		);
		expect(plan.canReconcileAll).toBe(true);
		expect(plan.gapMinor).toBe(0);
		expect(plan.exactPlan).toEqual([
			{ transactionId: 11, counterparty: 'Direct Food', date: '2026-06-02', purposeId: 2, purposeName: 'Food', amountMinor: 5_000_00, matchKind: 'exact' }
		]);
		expect(plan.reconcilePlan).toEqual([
			{ transactionId: 11, counterparty: 'Direct Food', date: '2026-06-02', purposeId: 2, purposeName: 'Food', amountMinor: 5_000_00, matchKind: 'exact' },
			{ transactionId: 10, counterparty: 'Advance A', date: '2026-06-01', purposeId: 1, purposeName: 'Venue', amountMinor: 6_000_00, matchKind: 'pooled' },
			{ transactionId: 10, counterparty: 'Advance A', date: '2026-06-01', purposeId: 3, purposeName: 'Swag', amountMinor: 4_000_00, matchKind: 'pooled' }
		]);
	});

	it('detects mismatch and still identifies unambiguous exact matches', () => {
		const plan = planProjectAllocations(
			'expense',
			[
				{ transactionId: 1, counterparty: 'Cash', date: '2026-06-01', availableMinor: 8_000_00 },
				{ transactionId: 2, counterparty: 'Catering', date: '2026-06-02', availableMinor: 3_000_00 }
			],
			[
				{ purposeId: 1, name: 'Food', neededMinor: 3_000_00 },
				{ purposeId: 2, name: 'Venue', neededMinor: 9_000_00 }
			]
		);
		expect(plan.canReconcileAll).toBe(false);
		expect(plan.gapMinor).toBe(-1_000_00);
		expect(plan.canMatchExact).toBe(true);
		expect(plan.exactPlan).toHaveLength(1);
		expect(plan.exactPlan[0]).toMatchObject({ transactionId: 2, purposeId: 1, amountMinor: 3_000_00 });
	});

	it('never flags ambiguous duplicate amounts as unambiguous exact matches', () => {
		const plan = planProjectAllocations(
			'expense',
			[
				{ transactionId: 1, counterparty: 'A', date: '2026-06-01', availableMinor: 1_000_00 },
				{ transactionId: 2, counterparty: 'B', date: '2026-06-02', availableMinor: 1_000_00 }
			],
			[
				{ purposeId: 1, name: 'P1', neededMinor: 1_000_00 },
				{ purposeId: 2, name: 'P2', neededMinor: 2_000_00 }
			]
		);
		expect(plan.canMatchExact).toBe(false);
		expect(plan.exactPlan).toEqual([]);
	});
});

describe('project pool DB flows', () => {
	it('creates purposes with manual expected amounts, updates them, links pooled txns, and auto-allocates', async () => {
		const w = world();
		const projectId = await createProject(w.ctx, { name: 'June Meetup' });
		const foodId = await createProjectPurpose(w.ctx, projectId, { name: 'Food', kind: 'expense', expectedMinor: 500_000_00 });
		const venueId = await createProjectPurpose(w.ctx, projectId, { name: 'Venue', kind: 'expense', expectedMinor: 1_000_000_00 });
		await updateProjectPurposeExpected(w.ctx, projectId, foodId, 600_000_00);
		await expect(updateProjectPurposeExpected(w.ctx, projectId, foodId, null)).rejects.toMatchObject({ status: 400 });
		await expect(updateProjectPurposeExpected(w.ctx, projectId, foodId, 0)).rejects.toMatchObject({ status: 400 });

		w.txn(101, 1, -1_000_000_00, 'Advance Lead', '2026-06-01');
		w.txn(102, 1, -600_000_00, 'Catering Shop', '2026-06-02');
		w.txn(201, 2, -500_000_00, 'Foreign Org', '2026-06-01');

		const linkable = await listLinkableTransactions(w.ctx, projectId);
		expect(linkable.map((t) => t.transactionId)).toEqual([102, 101]);

		await linkProjectTransaction(w.ctx, projectId, 101);
		await linkProjectTransaction(w.ctx, projectId, 102);

		// Cross-org transaction cannot be linked.
		await expect(linkProjectTransaction(w.ctx, projectId, 201)).rejects.toMatchObject({ status: 404 });

		// Headline moneyOutMinor already reflects expected amounts before allocation, while recordedMoneyOutMinor stays bank-true (0).
		const beforeDetail = await projectDetail(w.ctx, projectId);
		expect(beforeDetail.moneyOutMinor).toBe(1_600_000_00);
		expect(beforeDetail.recordedMoneyOutMinor).toBe(0);
		expect(await transactionProjectPools(w.ctx, 101)).toEqual([{ projectId, projectName: 'June Meetup', amountMinor: 1_000_000_00 }]);

		const before = await projectPoolSummary(w.ctx, projectId);
		expect(before.expense.canReconcileAll).toBe(true);
		expect(before.expense.reconcilePlan).toHaveLength(2);

		const res = await applyProjectAutoAllocation(w.ctx, projectId, 'expense', 'reconcile');
		expect(res).toMatchObject({ kind: 'expense', mode: 'reconcile', allocationsCreated: 2, transactionsUpdated: 2, totalAllocatedMinor: 1_600_000_00 });

		const afterDetail = await projectDetail(w.ctx, projectId);
		expect(afterDetail.moneyOutMinor).toBe(1_600_000_00);
		expect(afterDetail.recordedMoneyOutMinor).toBe(1_600_000_00);
		expect(afterDetail.purposes.find((p) => p.purposeId === foodId)).toMatchObject({ recordedMinor: 600_000_00, expectedMinor: 600_000_00, differenceMinor: 0 });
		expect(afterDetail.purposes.find((p) => p.purposeId === venueId)).toMatchObject({ recordedMinor: 1_000_000_00, expectedMinor: 1_000_000_00, differenceMinor: 0 });

		const afterPool = await projectPoolSummary(w.ctx, projectId);
		expect(afterPool.expense.poolRemainingMinor).toBe(0);
		expect(afterPool.expense.purposeRemainingMinor).toBe(0);
	});

	it('supports splitting a single transaction across two projects and refuses over-pooling', async () => {
		const w = world();
		const p1 = await createProject(w.ctx, { name: 'Event A' });
		const p2 = await createProject(w.ctx, { name: 'Event B' });
		w.txn(1, 1, -1_000_000_00, 'Shared Advance');
		await linkProjectTransaction(w.ctx, p1, 1, 600_000_00);
		await expect(linkProjectTransaction(w.ctx, p2, 1, 500_000_00)).rejects.toMatchObject({ status: 400 });
		await linkProjectTransaction(w.ctx, p2, 1, 400_000_00);
		await unlinkProjectTransaction(w.ctx, p2, 1);
		expect(await transactionProjectPools(w.ctx, 1)).toEqual([{ projectId: p1, projectName: 'Event A', amountMinor: 600_000_00 }]);
	});

	it('refuses reconcile when totals disagree, allows exact-mode match, and requires permissions', async () => {
		const w = world();
		const projectId = await createProject(w.ctx, { name: 'Partial' });
		await createProjectPurpose(w.ctx, projectId, { name: 'Food', kind: 'expense', expectedMinor: 300_000_00 });
		await createProjectPurpose(w.ctx, projectId, { name: 'Venue', kind: 'expense', expectedMinor: 900_000_00 });
		w.txn(1, 1, -300_000_00, 'Catering');
		w.txn(2, 1, -800_000_00, 'Advance');
		await linkProjectTransaction(w.ctx, projectId, 1);
		await linkProjectTransaction(w.ctx, projectId, 2);

		await expect(applyProjectAutoAllocation(w.ctx, projectId, 'expense', 'reconcile')).rejects.toMatchObject({ status: 400 });
		const exactRes = await applyProjectAutoAllocation(w.ctx, projectId, 'expense', 'exact');
		expect(exactRes).toMatchObject({ allocationsCreated: 1, transactionsUpdated: 1, totalAllocatedMinor: 300_000_00 });

		const readOnly = w.ctxFor(1, (p) => p === 'ViewTransactions' || p === 'ManageProjects');
		const err = await linkProjectTransaction(readOnly, projectId, 2).catch((e) => e);
		expect(isHttpError(err) && err.status).toBe(403);
	});
});
