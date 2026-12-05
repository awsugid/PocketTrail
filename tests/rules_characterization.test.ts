// Characterization of the cross-surface business rules, written BEFORE the single-source
// refactor so every surface (list, detail, MCP, My work, ledger counts) is pinned to the same
// answers while the code moves. Product rules: approval is per WHOLE expense; anyone who is or
// ever was responsible cannot approve; zero eligible reviewers = blocked (never waived);
// income never needs approval.
import { describe, expect, it } from 'vitest';
import { isRedirect } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import { expenseReview, expenseReviews, decideExpense } from '../src/lib/server/expense_reviews';
import { submitDocumentation, txnDetail, type TxnCtx } from '../src/lib/server/txns';
import { filteredLedgerPage } from '../src/lib/server/ledger';
import { parseListFilters } from '../src/lib/server/list_filters';
import { readListData } from '../src/lib/server/list_data';
import { myWork, myWorkCount } from '../src/lib/server/my_work';
import { mcpMessage, type Credential } from '../src/lib/server/mcp';
import { mcpRead } from '../src/lib/server/mcp_read';
import type { Permission } from '../src/lib/server/permissions';

const PERMS: Permission[] = ['ViewTransactions', 'DocumentTransactions', 'ApproveTransactions'];

/**
 * Members: 1 Alice, 2 Budi, 3 Citra, 4 Dewi (all Reviewers).
 *  T1 expense  -100  P1(Budi)+P2(Alice)  submitted by Budi          -> pending_review (eligible Citra, Dewi)
 *  T2 income    100  no explanation                                  -> needs_details (never needs approval)
 *  T3 expense  -200  unallocated                                     -> needs_details
 *  T4 expense  -300  P3(Budi) ready, never submitted                 -> needs_details
 *  T5 expense  -400  P4(Budi) submitted, approved by Citra           -> approved
 *  T6 expense  -500  P5(Budi) submitted, changes requested by Dewi   -> changes_requested
 *  T7 expense  -600  P6(all four members) submitted                  -> no_eligible_reviewer (blocked, not waived)
 *  T8 income    800  explained                                       -> complete
 */
async function world() {
	const { db, sqlite } = testDatabase();
	sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('a','a@test','Alice',0),('b','b@test','Budi',0),('c','c@test','Citra',0),('d','d@test','Dewi',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'demo','Demo',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'a',1,'alice',0),(2,1,'b',1,'budi',0),(3,1,'c',1,'citra',0),(4,1,'d',1,'dewi',0);
 INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
 INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,explanation,responsible_membership_id,created_at,updated_at) VALUES
  (1,1,1,'2026-01-01','Coffee',-100,'',1,0,0),(2,1,1,'2026-01-02','Income',100,'',1,0,0),(3,1,1,'2026-01-03','Loose',-200,'',2,0,0),
  (4,1,1,'2026-01-04','Draft',-300,'',2,0,0),(5,1,1,'2026-01-05','Done',-400,'',2,0,0),(6,1,1,'2026-01-06','Redo',-500,'',2,0,0),
  (7,1,1,'2026-01-07','Blocked',-600,'',1,0,0),(8,1,1,'2026-01-08','Grant',800,'Sponsor grant',1,0,0);
 INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at) VALUES
  (1,1,'Coffee','expense','No receipt available',1,0,0),(2,1,'Supplies','expense','No invoice available',1,0,0),(3,1,'Draft purpose','expense','Ready notes',1,0,0),
  (4,1,'Done purpose','expense','Ready notes',1,0,0),(5,1,'Redo purpose','expense','Ready notes',1,0,0),(6,1,'Everyone','expense','Ready notes',1,0,0);
 INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,50,0),(1,1,2,50,0),(1,4,3,300,0),(1,5,4,400,0),(1,6,5,500,0),(1,7,6,600,0);
 INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(1,2,0),(2,1,0),(3,2,0),(4,2,0),(5,2,0),(6,1,0),(6,2,0),(6,3,0),(6,4,0);`);
	const members = ([['a', 'Alice'], ['b', 'Budi'], ['c', 'Citra'], ['d', 'Dewi']] as const).map(([user_id, name], i) => ({ id: i + 1, org_id: 1, user_id, name, email: user_id + '@test', role_id: 1, handle: user_id, created_at: 0, removed_at: null, invited: 0 }));
	const ctx = (id = 1): TxnCtx => {
		const member = members[id - 1]!;
		return {
			db, org: { id: 1, slug: 'demo', name: 'Demo', is_synthetic: 1, notification_cutoff_date: null, notification_revision: 0, created_at: 0, creator_membership_id: 1, notifications_enabled: 0, income_explanation_role_id: null },
			user: { id: member.user_id, name: member.name, email: member.email, google_sub: null, picture: null, is_platform_admin: 0, created_at: 0 }, memberRows: members,
			roleRows: [{ id: 1, org_id: 1, name: 'Reviewer', permissions: JSON.stringify(PERMS) }], can: () => true,
			env: { DB: db, DOCUMENTS: { put: async () => undefined, get: async () => null } }, config: { secret: 'test', localDev: true, googleClientId: null }, session: { uid: member.user_id, csrf: 'test', exp: 9999999999 }
		} as unknown as TxnCtx;
	};
	const submit = async (txn: number, by: number) => {
		const row = await db.prepare('SELECT revision FROM transactions WHERE id=?1').bind(txn).first<{ revision: number }>();
		const form = new FormData(); form.set('revision', String(row!.revision));
		const result = await submitDocumentation(ctx(by), txn, form).catch((e) => e);
		expect(isRedirect(result), JSON.stringify(result)).toBe(true);
	};
	const tenant = (id = 1) => ({ ...ctx(id), permissions: new Set<Permission>(PERMS), can: (p: Permission) => PERMS.includes(p) });
	// T1 stays pending; T5 approved; T6 changes requested; T7 blocked.
	for (const [txn, by] of [[1, 2], [5, 2], [6, 2], [7, 2]] as const) await submit(txn, by);
	await decideExpense(ctx(3), 5, (await expenseReview(db, 1, 5, [3])).revision!, 'OK', false);
	await decideExpense(ctx(4), 6, (await expenseReview(db, 1, 6, [4])).revision!, 'Need receipts', true);
	return { db, sqlite, ctx, tenant, submit };
}

const EXPECTED = {
	1: { state: 'pending_review', status: 'pending_review', label: 'Pending review', income: false },
	2: { state: 'not_required', status: 'needs_details', label: 'Needs details', income: true },
	3: { state: 'needs_details', status: 'needs_details', label: 'Needs details', income: false },
	4: { state: 'needs_details', status: 'needs_details', label: 'Needs details', income: false },
	5: { state: 'approved', status: 'approved', label: 'Approved', income: false },
	6: { state: 'changes_requested', status: 'changes_requested', label: 'Changes requested', income: false },
	7: { state: 'no_eligible_reviewer', status: 'pending_review', label: 'Pending review', income: false },
	8: { state: 'not_required', status: 'complete', label: 'Complete', income: true }
} as const;

const NEEDS_DETAILS_FLAG = { 1: true, 2: true, 3: true, 4: true, 5: false, 6: true, 7: true, 8: false } as const;

describe('characterization: one status answer on every surface', () => {
	it('review state, list status, MCP detail/list and ledger counts agree for every transaction', async () => {
		const w = await world();
		const viewer = { membershipIds: [3] };
		const list = (await readListData(w.db, 1, viewer as never)).entries;
		const credential: Credential = { orgSlug: 'demo', clientId: 'test', tokenHash: '', expiresAt: Date.now() + 60000, audience: 'https://test/mcp' };
		const call = async (name: string, args = {}) => JSON.parse(((await mcpMessage(w.db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as any).result.content[0].text)).data;
		const reviews = await expenseReviews(w.db, 1, [3]);
		for (const [id, want] of Object.entries(EXPECTED)) {
			const txn = Number(id);
			expect(reviews.get(txn)!.state, `review ${id}`).toBe(want.state);
			const entry = list.find((t) => t.id === txn)!;
			expect(entry.status, `list ${id}`).toBe(want.status);
			const detail = await call('transaction_details', { id: txn });
			expect(detail, `mcp ${id}`).toMatchObject({ status: want.status, statusLabel: want.label, review: { state: want.state } });
		}
		// The OAuth read path returns the same detail as the legacy-credential path above.
		const oauth = { ...credential, userId: 'c', scopes: ['finance:read'], grantId: 'g', allOrgs: true };
		for (const id of Object.keys(EXPECTED)) {
			const viaOauth = (await mcpRead(oauth, [w.tenant(3) as unknown as TxnCtx], 'transaction_details', { id: Number(id) })).data as any;
			expect(viaOauth, `oauth ${id}`).toMatchObject({ status: EXPECTED[Number(id) as keyof typeof EXPECTED].status, statusLabel: EXPECTED[Number(id) as keyof typeof EXPECTED].label });
		}
		const mcpList = (await mcpRead(oauth, [w.tenant(3) as unknown as TxnCtx], 'list_transactions', {})).data as any;
		expect(Object.fromEntries(mcpList.entries.map((e: any) => [e.id, e.status]))).toEqual(Object.fromEntries(Object.entries(EXPECTED).map(([id, v]) => [Number(id), v.status])));
		const counts = (await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams()), viewer as never)).summary.counts;
		expect(counts).toMatchObject({ all: 8, needsDetails: 3, inReview: 2, approved: 1, changesRequested: 1, complete: 1 });
	});

	it('transaction detail agrees with the list on label and needs-details for every transaction', async () => {
		const w = await world();
		for (const [id, want] of Object.entries(EXPECTED)) {
			const detail = await txnDetail(w.ctx(3), Number(id));
			expect(detail.review.state, `detail review ${id}`).toBe(want.state);
			expect(detail.isIncome).toBe(want.income);
			// CURRENT quirk (to be replaced): for allocated expenses `needsDetails` means "not approved".
			expect(detail.needsDetails, `needsDetails ${id}`).toBe(NEEDS_DETAILS_FLAG[Number(id) as keyof typeof NEEDS_DETAILS_FLAG]);
			// Income never carries review; unallocated expenses are the one place the detail label
			// historically came from stored status instead of the review ("Pending review").
			if (Number(id) === 3) expect(detail.statusLabel).toBe('Pending review');
			else expect(detail.statusLabel, `label ${id}`).toBe(want.label);
		}
	});
});

describe('characterization: reviewer eligibility', () => {
	it('excludes current and former responsible members, blocks instead of waiving, and never reviews income', async () => {
		const w = await world();
		const reviews = await expenseReviews(w.db, 1, [3]);
		expect(reviews.get(1)!.eligibleReviewers.map((r) => r.membershipId)).toEqual([3, 4]);
		expect(reviews.get(1)!.excludedReviewers.map((r) => r.membershipId)).toEqual([1, 2]);
		expect(reviews.get(7)).toMatchObject({ state: 'no_eligible_reviewer', eligibleReviewers: [], viewerCanDecide: false });
		expect(reviews.get(7)!.excludedReviewers.map((r) => r.membershipId)).toEqual([1, 2, 3, 4]);
		for (const income of [2, 8]) expect(reviews.get(income)).toMatchObject({ state: 'not_required', eligibleReviewers: [], excludedReviewers: [], viewerCanDecide: false, viewerIneligibleReason: null });
		// Citra can decide T1, Alice cannot; neither can decide income.
		expect(reviews.get(1)!.viewerCanDecide).toBe(true);
		expect((await expenseReviews(w.db, 1, [1])).get(1)).toMatchObject({ viewerCanDecide: false, viewerIneligibleReason: 'responsible_for_purpose' });
		await expect(decideExpense(w.ctx(1), 1, reviews.get(1)!.revision!, 'mine', false)).rejects.toMatchObject({ status: 403 });
		await expect(decideExpense(w.ctx(3), 7, reviews.get(7)!.revision!, 'no one', false)).rejects.toMatchObject({ status: 403 });
		await expect(decideExpense(w.ctx(3), 8, 0, '', false)).rejects.toMatchObject({ status: 400 });
	});
});

describe('characterization: needs my action and My work', () => {
	it('derives the viewer tone and the My work queues from the same review projection', async () => {
		const w = await world();
		const toneOf = async (member: number, txn: number) => (await readListData(w.db, 1, { membershipIds: [member] } as never)).entries.find((t) => t.id === txn)!.tone;
		// Pending T1: eligible reviewer -> 'review'; its responsible members and others -> 'waiting'.
		expect(await toneOf(3, 1)).toBe('review');
		expect(await toneOf(1, 1)).toBe('waiting');
		expect(await toneOf(2, 1)).toBe('waiting');
		// Blocked T7: nobody can decide -> everyone waits.
		expect(await toneOf(3, 7)).toBe('waiting');
		// Draft T3/T4 and changes-requested T6 are the responsible member's action.
		expect(await toneOf(2, 3)).toBe('action');
		expect(await toneOf(2, 6)).toBe('action');
		expect(await toneOf(3, 6)).toBe('none');
		expect(await toneOf(3, 5)).toBe('none');
		// Income needs no review: complete income is quiet, incomplete income is its recipient's action.
		expect(await toneOf(3, 8)).toBe('none');
		expect(await toneOf(1, 2)).toBe('action');
		const citra = await myWork(w.tenant(3));
		expect(citra.review.map((r) => r.txnId)).toEqual([1]);
		// Citra is responsible for the blocked T7 (zero eligible reviewers): waiting, with nobody to wait on.
		expect(citra.waiting).toEqual([{ id: 7, names: [] }]);
		const budi = await myWork(w.tenant(2));
		expect(budi.review).toEqual([]);
		expect(budi.waiting.map((t) => t.id).sort()).toEqual([1, 7]);
		expect((await myWork(w.tenant(1))).waiting.map((t) => t.id).sort()).toEqual([1, 7]);
		for (const id of [1, 2, 3, 4]) {
			const page = await myWork(w.tenant(id));
			expect(await myWorkCount(w.tenant(id))).toBe(page.explain.length + page.ready.length + page.review.length + page.imports.length);
		}
		const summary = (await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams()), { membershipIds: [3] } as never)).summary;
		expect(summary.counts.needsMyAction).toBe(1);
		expect(summary.needsActionCount).toBe(1);
		expect(summary.needsActionAmount).toBe(100);
		const filtered = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams('status=needs_action')), { membershipIds: [3] } as never);
		expect(filtered.entries.map((e) => e.id)).toEqual([1]);
	});

	it('purpose list tone: a purpose is a review item only for a viewer who can decide a funded expense', async () => {
		const w = await world();
		const purposeTone = async (member: number, purpose: number) => (await readListData(w.db, 1, { membershipIds: [member] } as never)).purposeEntries.find((p) => p.id === purpose)!.tone;
		// Consolidated: "review" comes from the funded expense's eligibility (viewerCanDecide), not from the
		// ApproveTransactions permission, so the responsible member (and anyone else who cannot decide) waits.
		expect(await purposeTone(3, 1)).toBe('review');
		expect(await purposeTone(2, 1)).toBe('waiting');
		expect(await purposeTone(1, 1)).toBe('waiting');
	});
});

describe('characterization: documentation owed (My work explain/ready)', () => {
	it('routes income to its recipient, legacy unallocated expenses to the responsible member and allocated expenses through purposes', async () => {
		const w = await world();
		const alice = await myWork(w.tenant(1));
		expect(alice.explain.map((t) => [t.id, t.income])).toEqual([[2, true]]);
		const budi = await myWork(w.tenant(2));
		expect(budi.explain.map((t) => [t.id, t.badge ?? null])).toEqual([[3, null]]);
		// Fully documented drafts and changes-requested expenses are "ready to (re)submit", not "explain".
		expect(budi.ready.map((t) => t.id)).toEqual([4, 6]);
		// Completing the income explanation / the legacy expense documentation clears them.
		w.sqlite.exec("UPDATE transactions SET explanation='Sponsor' WHERE id=2");
		expect((await myWork(w.tenant(1))).explain).toEqual([]);
		w.sqlite.exec("UPDATE transactions SET explanation='Taxi',evidence_unavailable_reason='No receipt' WHERE id=3");
		expect((await myWork(w.tenant(2))).explain).toEqual([]);
	});
});
