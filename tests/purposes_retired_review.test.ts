// The purpose-level review path is retired: purposes carry documentation, never decisions.
// Historical purpose decisions stay readable; every decision surface is the whole expense.
import { describe, expect, it } from 'vitest';
import { testDatabase } from './helpers/sqlite';
import { purposeDetail } from '../src/lib/server/purposes';
import type { TxnCtx } from '../src/lib/server/txns';

async function world() {
	const { db, sqlite } = testDatabase();
	sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('a','a@test','Alice',0),('c','c@test','Citra',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'demo','Demo',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'a',1,'alice',0),(2,1,'c',1,'citra',0);
 INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
 INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(1,1,1,'2026-01-01','Coffee',-100,1,0,0);
 INSERT INTO purposes(id,org_id,name,kind,notes,status,approved_by_membership_id,approved_at,approval_note,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Coffee','expense','Receipt on file','approved',2,5000,'Looked fine',1,0,0);
 INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,100,0);
 INSERT INTO purpose_audit(org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES(1,1,2,'approved','submitted','approved','{}',5000);`);
	const members = ([['a', 'Alice'], ['c', 'Citra']] as const).map(([user_id, name], i) => ({ id: i + 1, org_id: 1, user_id, name, email: user_id + '@test', role_id: 1, handle: user_id, created_at: 0, removed_at: null, invited: 0 }));
	const ctx = {
		db, org: { id: 1, slug: 'demo', name: 'Demo' }, user: { id: 'c', name: 'Citra', email: 'c@test' }, memberRows: members,
		roleRows: [{ id: 1, org_id: 1, name: 'Reviewer', permissions: '[]' }], can: () => true
	} as unknown as TxnCtx;
	return { db, ctx };
}

describe('retired purpose-level review', () => {
	it('keeps historical purpose decisions readable as history, with no decision capability', async () => {
		const { ctx } = await world();
		const detail = await purposeDetail(ctx, 1);
		expect(detail.status).toBe('approved');
		expect(detail.approvalNote).toBe('Looked fine');
		expect(detail.approvedByName).toBe('Citra');
		expect(detail.audit.map((a) => a.actionLabel)).toContain('Approved');
		expect(detail).not.toHaveProperty('approval');
		expect(detail.can).not.toHaveProperty('approve');
		expect(detail.can).not.toHaveProperty('requestChanges');
		// The purpose links to the expense review(s) it funds.
		expect(detail.expenseReviews.map((r) => r.transactionId)).toEqual([1]);
	});

	it('exposes no purpose-level decision action, MCP tool or domain function', async () => {
		const purposeRoute = await import('../src/routes/org/[slug]/purposes/[id]/+page.server');
		expect(Object.keys(purposeRoute.actions!)).toEqual(expect.not.arrayContaining(['approve', 'requestChanges']));
		const txnRoute = await import('../src/routes/org/[slug]/transactions/[id]/+page.server');
		expect(Object.keys(txnRoute.actions!)).toEqual(expect.arrayContaining(['approveExpense', 'requestExpenseChanges']));
		expect(Object.keys(txnRoute.actions!)).toEqual(expect.not.arrayContaining(['approve', 'requestChanges']));
		const purposes = await import('../src/lib/server/purposes');
		expect(purposes).not.toHaveProperty('reviewPurpose');
		const domain = await import('#lib/domain.ts');
		expect(domain).not.toHaveProperty('approveTransaction');
		expect(domain).not.toHaveProperty('requestChanges');
	}, 30_000);
});
