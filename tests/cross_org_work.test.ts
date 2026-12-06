import { describe, expect, it } from 'vitest';
import type { D1Database } from '../src/lib/d1';
import { testDatabase } from './helpers/sqlite';
import { tenantContext, type LoginState, type MemberRow, type OrgRow, type RoleRow } from '../src/lib/server/auth';
import { claimWork, crossOrgWork, orgWorkCounts, userTenantContexts } from '../src/lib/server/cross_org_work';
import { claimNav } from '../src/lib/server/claims/nav';
import { ignoreClaim } from '../src/lib/server/claims';
import { requestClaimChanges } from '../src/lib/server/claims/decide';
import { claimsWorld, submit } from './helpers/claims_world';
import { myWork, myWorkCount } from '../src/lib/server/my_work';

const APPROVER = '["ViewTransactions","DocumentTransactions","ApproveTransactions"]';
const MEMBER = '["ViewTransactions","DocumentTransactions"]';
const NO_WORK = '["UpdateStock"]';

/** Counts every statement execution (all/first/run, and each statement of a batch). */
function counting(db: D1Database) {
	const counter = { queries: 0 };
	const wrap = (statement: ReturnType<D1Database['prepare']>): ReturnType<D1Database['prepare']> => ({
		bind: (...values) => wrap(statement.bind(...values)),
		first: (() => { counter.queries++; return statement.first(); }) as typeof statement.first,
		all: (() => { counter.queries++; return statement.all(); }) as typeof statement.all,
		run: (() => { counter.queries++; return statement.run(); }) as typeof statement.run
	});
	const wrapped: D1Database = {
		prepare: (query) => wrap(db.prepare(query)),
		batch: (statements) => { counter.queries += statements.length; return db.batch(statements); }
	};
	return { db: wrapped, counter };
}

function login(db: D1Database, userId: string, name = userId): LoginState {
	return {
		config: { secret: 'test', localDev: true, googleClientId: null },
		session: { uid: userId, csrf: 'csrf', exp: 9999999999 },
		user: { id: userId, email: `${userId}@test`, name, google_sub: null, picture: null, is_platform_admin: 0, created_at: 0 },
		db
	};
}

/** Independent per-org context (one org at a time) — what the org's own My work page builds. */
async function singleOrgContext(db: D1Database, auth: LoginState, orgId: number) {
	const org = (await db.prepare('SELECT * FROM organizations WHERE id=?1').bind(orgId).first<OrgRow>())!;
	const members = (await db.prepare(`SELECT m.id,m.org_id,m.user_id,m.role_id,m.handle,m.created_at,m.removed_at,m.invited,u.name,u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=?1 ORDER BY m.id`).bind(orgId).all<MemberRow>()).results;
	const roles = (await db.prepare('SELECT id,org_id,name,permissions FROM roles WHERE org_id=?1').bind(orgId).all<RoleRow>()).results;
	return tenantContext(auth, org, members, roles);
}

function world() {
	const { db, sqlite } = testDatabase();
	sqlite.exec(`
	INSERT INTO users(id,email,name,created_at) VALUES('alice','alice@test','Alice',0),('bob','bob@test','Bob',0),('carol','carol@test','Carol',0);
	INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'alpha','Alpha',0),(2,'beta','Beta',0),(3,'gamma','Gamma',0),(4,'delta','Delta',0),(5,'epsilon','Epsilon',0);
	INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Approver','${APPROVER}'),(2,1,'Member','${MEMBER}'),
		(3,2,'Approver','${APPROVER}'),(4,2,'Member','${MEMBER}'),(5,3,'Approver','${APPROVER}'),(6,4,'Stock','${NO_WORK}'),(7,5,'Approver','${APPROVER}');
	-- alpha: Alice approves.  beta: Alice is a plain member, Carol approves.  gamma: Alice REMOVED.
	-- delta: Alice has no My work access.  epsilon: Alice invited, not accepted.
	INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at,removed_at,invited) VALUES
		(1,1,'alice',1,'alice',0,NULL,0),(2,1,'bob',2,'bob',0,NULL,0),
		(3,2,'alice',4,'alice',0,NULL,0),(4,2,'bob',4,'bob',0,NULL,0),(5,2,'carol',3,'carol',0,NULL,0),
		(6,3,'alice',5,'alice',0,1,0),(7,3,'bob',5,'bob',0,NULL,0),
		(8,4,'alice',6,'alice',0,NULL,0),
		(9,5,'alice',7,'alice',0,NULL,1),(10,5,'bob',7,'bob',0,NULL,0),(11,4,'bob',6,'bob',0,NULL,0);
	INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',2),(2,2,'Main',4),(3,3,'Main',7),(4,4,'Main',11),(5,5,'Main',10);
	-- alpha txn 1: Bob's expense, pending review: Alice (approver) can decide it.
	-- beta txn 2: Alice's own expense pending review by Carol: Alice cannot decide, only wait.
	-- gamma txn 3: pending review, Alice's removed membership must not see it.
	INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,status,explanation,evidence_unavailable_reason,created_at,updated_at) VALUES
		(1,1,1,'2026-01-01','Alpha cafe',-100,2,'submitted','Lunch','No receipt',0,0),
		(2,2,2,'2026-01-02','Beta shop',-200,3,'submitted','Supplies','No receipt',0,0),
		(3,3,3,'2026-01-03','Gamma store',-300,7,'submitted','Parts','No receipt',0,0);
	INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES
		('r1',1,1,0,1,2),('r2',2,2,0,1,3),('r3',3,3,0,1,7);
	`);
	return { db, sqlite };
}

describe('cross-org My work', () => {
	it('keeps permissions strictly per organization', async () => {
		const { db } = world();
		const result = await crossOrgWork(login(db, 'alice'));
		const alpha = result.groups.find((g) => g.org.slug === 'alpha')!;
		const beta = result.groups.find((g) => g.org.slug === 'beta')!;

		const alphaReview = alpha.items.filter((i) => i.kind === 'review');
		expect(alphaReview).toHaveLength(1);
		expect(alphaReview[0]).toMatchObject({ viewerCanDecide: true, href: '/org/alpha/transactions/1', org: { id: 1, slug: 'alpha', name: 'Alpha' } });

		// Approver in alpha grants nothing in beta.
		expect(beta.work!.review).toEqual([]);
		expect(beta.items.some((i) => i.viewerCanDecide)).toBe(false);
		expect(beta.items.filter((i) => i.kind === 'review')).toEqual([]);
		expect(beta.items.find((i) => i.kind === 'waiting')).toMatchObject({ org: { slug: 'beta' }, viewerCanDecide: false, counted: false, subtitle: 'Waiting for Carol' });
		expect(beta.myWorkCount).toBe(0);
		expect(result.items.every((i) => i.href.startsWith(`/org/${i.org.slug}/`))).toBe(true);
	});

	it('contributes nothing from removed, invited, or no-access memberships but still lists joined orgs', async () => {
		const { db } = world();
		const result = await crossOrgWork(login(db, 'alice'));
		expect(result.groups.map((g) => g.org.slug)).toEqual(['Alpha', 'Beta', 'Delta'].map((n) => n.toLowerCase()));
		expect(result.items.some((i) => ['gamma', 'epsilon'].includes(i.org.slug))).toBe(false);
		const delta = result.groups.find((g) => g.org.slug === 'delta')!;
		expect(delta).toMatchObject({ work: null, myWorkCount: 0, items: [] });
		expect(result.orgs).toEqual([
			{ id: 1, slug: 'alpha', name: 'Alpha', logoUrl: null, myWorkCount: 1 },
			{ id: 2, slug: 'beta', name: 'Beta', logoUrl: null, myWorkCount: 0 },
			{ id: 4, slug: 'delta', name: 'Delta', logoUrl: null, myWorkCount: 0 }
		]);
		expect(result.total).toBe(1);
	});

	it('counts match each organization\'s own My work page and org layout badge', async () => {
		const { db, sqlite } = world();
		// Extra owed work and an import in alpha so counts are non-trivial.
		sqlite.exec(`INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(10,1,1,'2026-02-01','Owed',-50,1,0,0);
			UPDATE roles SET permissions='["ViewTransactions","DocumentTransactions","ApproveTransactions","ImportStatements"]' WHERE id=1;
			INSERT INTO import_batches(id,org_id,pocket_id,filename,status,created_by_membership_id,created_at) VALUES(1,1,1,'a.csv','pending',1,0)`);
		const auth = login(db, 'alice');
		const combined = await crossOrgWork(auth);
		for (const org of combined.orgs) {
			const ctx = await singleOrgContext(db, auth, org.id);
			expect(org.myWorkCount, org.slug).toBe(await myWorkCount(ctx));
			const group = combined.groups.find((g) => g.org.id === org.id)!;
			if (group.work) {
				const own = await myWork(ctx);
				expect(group.work.review.length).toBe(own.review.length);
				expect(group.work.explain.length).toBe(own.explain.length);
				expect(group.items.filter((i) => i.counted).length).toBe(org.myWorkCount);
			}
		}
		expect(combined.orgs.find((o) => o.slug === 'alpha')!.myWorkCount).toBeGreaterThan(2);
		expect(combined.groups.find((g) => g.org.slug === 'alpha')!.items.some((i) => i.kind === 'import')).toBe(true);
		expect(await orgWorkCounts(auth)).toEqual(combined.orgs);
	});

	it('builds every context from that organization\'s rows only', async () => {
		const { db } = world();
		const contexts = await userTenantContexts(login(db, 'alice'));
		for (const ctx of contexts) {
			expect(ctx.memberRows.every((m) => m.org_id === ctx.org.id)).toBe(true);
			expect(ctx.roleRows.every((r) => r.org_id === ctx.org.id)).toBe(true);
		}
		const byOrg = Object.fromEntries(contexts.map((c) => [c.org.slug, c]));
		expect(byOrg.alpha!.can('ApproveTransactions')).toBe(true);
		expect(byOrg.beta!.can('ApproveTransactions')).toBe(false);
		expect(byOrg.delta!.can('ViewTransactions')).toBe(false);
		const auth = login(db, 'alice');
		expect(() => tenantContext(auth, byOrg.alpha!.org, byOrg.beta!.memberRows, byOrg.alpha!.roleRows)).toThrow();
		// A user with no joined orgs gets an empty, query-light result.
		expect(await crossOrgWork(login(db, 'nobody'))).toEqual({ groups: [], items: [], orgs: [], total: 0 });
	});

	it('stays bounded: query count is independent of transaction volume and linear in organizations', async () => {
		async function measure(txnsPerOrg: number, orgSlugs: number[]) {
			const { db, sqlite } = world();
			let id = 100;
			const insert = sqlite.prepare(`INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,0)`);
			const request = sqlite.prepare(`INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES(?,?,?,0,1,?)`);
			const pocket: Record<number, number> = { 1: 1, 2: 2 };
			const owner: Record<number, number> = { 1: 2, 2: 3 };
			for (const org of [1, 2]) {
				for (let i = 0; i < txnsPerOrg; i++) {
					id++;
					insert.run(id, org, pocket[org]!, '2026-03-01', `Vendor ${id}`, i % 7 === 0 ? 500 : -100 - i, owner[org]!, 'submitted');
					if (i % 3 === 0 && i % 7 !== 0) request.run(`rq${id}`, org, id, owner[org]!);
				}
			}
			const counted = counting(db);
			const result = await crossOrgWork(login(counted.db, 'alice'));
			return { queries: counted.counter.queries, result };
		}
		const small = await measure(3, [1, 2]);
		const large = await measure(150, [1, 2]);
		expect(large.result.groups.find((g) => g.org.slug === 'alpha')!.items.length).toBeGreaterThan(small.result.groups.find((g) => g.org.slug === 'alpha')!.items.length);
		expect(large.queries).toBe(small.queries);

		// 3 org-resolution queries + fixed per-org cost; adding orgs adds only the per-org cost.
		const { db: oneDb, sqlite } = world();
		sqlite.exec(`UPDATE memberships SET removed_at=1 WHERE user_id='alice' AND org_id<>1`);
		const one = counting(oneDb);
		await crossOrgWork(login(one.db, 'alice'));
		const perOrg = one.counter.queries - 3;
		expect(perOrg).toBeGreaterThan(0);
		expect(perOrg).toBeLessThanOrEqual(15);
		const { db: threeDb } = world();
		const three = counting(threeDb);
		const threeResult = await crossOrgWork(login(three.db, 'alice'));
		// alpha and beta each cost `perOrg`; delta (no access) costs 0.
		expect(three.counter.queries).toBe(3 + perOrg * 2);
		expect(threeResult.groups).toHaveLength(3);
	});
});


describe('reimbursement claims in My work and the shell', () => {
	const asLogin = (w: ReturnType<typeof claimsWorld>, userId: string) => login(w.db, userId);

	it('a claimant with no organization sees own claims to revise and nothing else', async () => {
		const w = claimsWorld();
		const waiting = await submit(w, 'c1', { description: 'Konsumsi rapat' });
		const revise = await submit(w, 'c1', { description: 'Cetak spanduk', amountMinor: 8_000_000 });
		await requestClaimChanges(w.env, w.actor('a1'), { claimId: revise, revision: 1, orgId: 1, note: 'Struknya buram' });

		const work = await claimWork(asLogin(w, 'c1'));
		expect(work).toEqual({
			needsRevision: [{ id: revise, title: 'Cetak spanduk', amountMinor: 8_000_000, purchaseDate: '2026-11-28', href: `/reimburse/${revise}`, orgName: 'Org One' }],
			reviewer: false,
			poolCount: 0,
			count: 1
		});
		expect(waiting).not.toBe(revise);
		expect(await claimNav(w.db, 'c1')).toEqual({ reviewer: false, poolCount: 0 });
		expect(await claimWork(asLogin(w, 'z1'))).toEqual({ needsRevision: [], reviewer: false, poolCount: 0, count: 0 });
	});

	it('a pool reviewer counts waiting pooled claims, minus the ones they ignored and their own', async () => {
		const w = claimsWorld();
		const first = await submit(w, 'c1');
		await submit(w, 'c2');
		await submit(w, 'mc'); // Mira is an approver and the claimant: never in her own count
		expect(await claimNav(w.db, 'a1')).toEqual({ reviewer: true, poolCount: 3 });
		expect(await claimNav(w.db, 'mc')).toEqual({ reviewer: true, poolCount: 2 });
		await ignoreClaim(w.db, 'a1', first);
		expect((await claimWork(asLogin(w, 'a1'))).poolCount).toBe(2);
		expect((await claimWork(asLogin(w, 'b1'))).poolCount).toBe(3);

		const mine = await claimWork(asLogin(w, 'mc'));
		expect(mine).toMatchObject({ reviewer: true, poolCount: 2, needsRevision: [], count: 2 });
	});

	it('only people who may approve somewhere are reviewers', async () => {
		const w = claimsWorld();
		await submit(w, 'c1');
		for (const user of ['c2', 'd1', 'v1', 'x1', 'i1', 'r1', 'z1']) expect((await claimNav(w.db, user)).reviewer, user).toBe(false);
		for (const user of ['a1', 'b1', 'o1', 'p1']) expect((await claimNav(w.db, user)).reviewer, user).toBe(true);
	});
});
