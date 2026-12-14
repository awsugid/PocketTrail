import { describe, expect, it } from 'vitest';
import { testDatabase } from './helpers/sqlite';
import type { Permission } from '../src/lib/server/permissions';
import type { TxnCtx } from '../src/lib/server/txns';
import {
	ignoreOffsettingTransactions,
	listIgnorableTransactions,
	offsetGroupForTransaction,
	restoreOffsetGroup
} from '../src/lib/server/txns';
import { filteredLedgerPage } from '../src/lib/server/ledger';
import { listViewer } from '../src/lib/server/list_data';
import { parseListFilters } from '../src/lib/server/list_filters';
import { createProject, linkProjectTransaction, listLinkableTransactions } from '../src/lib/server/projects';

function world(granted: Permission[] = ['ViewTransactions', 'DocumentTransactions', 'ManagePurposes', 'ManageProjects', 'ApproveTransactions']) {
	const { db, sqlite } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','alice@example.test','Alice',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'jkt','Jakarta',1,0), (2,'bdg','Bandung',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin',?1), (20,2,'Admin',?1)", JSON.stringify(granted));
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'alice',0), (2,2,'u1',20,'alice',0)");
	run("INSERT INTO pockets (id, org_id, name, opening_balance_minor, owner_membership_id) VALUES (1,1,'Main Pocket',0,1), (2,2,'Main Pocket',0,2)");

	const ctx = {
		user: { id: 'u1', name: 'Alice', email: 'alice@example.test' },
		db,
		env: {},
		org: { id: 1, slug: 'jkt', name: 'Jakarta', income_explanation_role_id: null, notifications_enabled: 1, notification_cutoff_date: null },
		memberRows: [{ id: 1, org_id: 1, user_id: 'u1', role_id: 10, handle: 'alice', created_at: 0, removed_at: null, invited: 0, name: 'Alice', email: 'alice@example.test' }],
		roleRows: [{ id: 10, org_id: 1, name: 'Admin', permissions: JSON.stringify(granted) }],
		can: (p: Permission) => granted.includes(p)
	} as unknown as TxnCtx;

	const txn = (id: number, orgId: number, pocketId: number, amountMinor: number, counterparty: string, date = '2026-10-27', status = 'pending') =>
		run(
			"INSERT INTO transactions (id,org_id,pocket_id,txn_date,counterparty,amount_minor,status,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,0,0)",
			id, orgId, pocketId, date, counterparty, amountMinor, status
		);

	return { db, sqlite, ctx, txn };
}

describe('paired zero-sum offsetting transfers', () => {
	it('ignores a balanced pair, excludes it from ledger totals & project pool, exposes status=ignored, and restores as a whole group', async () => {
		const w = world();
		w.txn(1, 1, 1, 90_999_999_00, 'Main Pocket', '2026-10-27');
		w.txn(2, 1, 1, -90_999_999_00, 'Main Pocket', '2026-10-27');
		w.txn(3, 1, 1, -500_000_00, 'Real Catering', '2026-10-28');
		const projectId = await createProject(w.ctx, { name: 'Community Day' });

		expect((await listIgnorableTransactions(w.ctx)).map((t) => t.transactionId)).toEqual([3, 2, 1]);

		const groupId = await ignoreOffsettingTransactions(w.ctx, [1, 2], 'Test transfer pair');
		expect(groupId).toBeGreaterThan(0);

		// Excluded from default ledger rows and Money in / Money out totals.
		const active = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams()), listViewer(w.ctx));
		expect(active.entries.map((e) => e.id)).toEqual([3]);
		expect(active.summary.incomeMinor).toBe(0);
		expect(active.summary.expenseMinor).toBe(500_000_00);
		expect(active.summary.counts.all).toBe(1);
		expect(active.summary.counts.ignored).toBe(2);

		// Inspectable via status=ignored.
		const ignoredPage = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams('status=ignored')), listViewer(w.ctx));
		expect(ignoredPage.entries.map((e) => e.id)).toEqual([2, 1]);
		expect(ignoredPage.entries.every((e) => e.ignored)).toBe(true);

		// Excluded from Project pool linkable picker and refused by linkProjectTransaction.
		expect((await listLinkableTransactions(w.ctx, projectId)).map((t) => t.transactionId)).toEqual([3]);
		await expect(linkProjectTransaction(w.ctx, projectId, 1)).rejects.toMatchObject({ status: 400 });

		// Detail view shows reason and offsetting partner.
		const detail = await offsetGroupForTransaction(w.db, 1, 1);
		expect(detail).toMatchObject({ groupId, reason: 'Test transfer pair', createdByName: 'Alice' });
		expect(detail?.partners.map((p) => p.id)).toEqual([2]);

		// Restoring brings both rows back together.
		await restoreOffsetGroup(w.ctx, groupId);
		const restored = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams()), listViewer(w.ctx));
		expect(restored.entries.map((e) => e.id)).toEqual([3, 2, 1]);
		expect(restored.summary.counts.ignored).toBe(0);
		expect(await offsetGroupForTransaction(w.db, 1, 1)).toBeNull();
	});

	it('supports multi-transaction zero-sum reversals (1 out + 2 in) and rejects invalid/unauthorized requests', async () => {
		const w = world();
		w.txn(10, 1, 1, -100_000_00, 'Wrong Recipient');
		w.txn(11, 1, 1, 60_000_00, 'Refund Part 1');
		w.txn(12, 1, 1, 40_000_00, 'Refund Part 2');
		w.txn(13, 1, 1, -50_000_00, 'Approved Expense', '2026-10-27', 'approved');
		w.txn(14, 1, 1, 50_000_00, 'Income Match');
		w.txn(99, 2, 2, 100_000_00, 'Foreign Org');

		// Unbalanced, single, blank reason, approved, and cross-org are rejected.
		await expect(ignoreOffsettingTransactions(w.ctx, [10, 11], 'Short')).rejects.toMatchObject({ status: 400 });
		await expect(ignoreOffsettingTransactions(w.ctx, [10], 'Single')).rejects.toMatchObject({ status: 400 });
		await expect(ignoreOffsettingTransactions(w.ctx, [10, 11, 12], '   ')).rejects.toMatchObject({ status: 400 });
		await expect(ignoreOffsettingTransactions(w.ctx, [13, 14], 'Approved')).rejects.toMatchObject({ status: 400 });
		await expect(ignoreOffsettingTransactions(w.ctx, [10, 99], 'Cross org')).rejects.toMatchObject({ status: 404 });

		// Viewer without ApproveTransactions gets 403.
		const viewer = world(['ViewTransactions', 'DocumentTransactions']);
		viewer.txn(1, 1, 1, 10_000_00, 'A');
		viewer.txn(2, 1, 1, -10_000_00, 'B');
		await expect(ignoreOffsettingTransactions(viewer.ctx, [1, 2], 'Nope')).rejects.toMatchObject({ status: 403 });

		// Balanced 1-to-2 reversal succeeds.
		const groupId = await ignoreOffsettingTransactions(w.ctx, [10, 11, 12], 'Mistransfer returned in two transfers');
		const info = await offsetGroupForTransaction(w.db, 1, 10);
		expect(info?.partners.map((p) => p.id).sort()).toEqual([11, 12]);
		expect(groupId).toBeGreaterThan(0);

		// Foreign org cannot restore.
		await expect(restoreOffsetGroup(viewer.ctx, groupId)).rejects.toMatchObject({ status: 403 });
	});
});
