// Reimbursement-claim schema (migrations 0028 and 0029) against the real
// migrations in SQLite: applies from scratch and on top of production-shaped
// data, CHECKs and indexes hold, and the rebuilt conflict view still excludes
// everyone the 0023 view excluded, plus the claimant who is a member.
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { expenseReview } from '../src/lib/server/expense_reviews';
import { wrapSqlite } from './helpers/sqlite';
import {
	CLAIM_STATUSES,
	CLAIM_TRANSITIONS,
	CLAIM_TRANSFER_FEE_MAX_MINOR,
	MAX_OPEN_CLAIMS,
	canOpenAnotherClaim,
	canTransitionClaim,
	changesExpiresAtMs,
	isOpenClaimStatus,
	poolExpiresAtMs
} from '../src/lib/claims';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = join(ROOT, 'migrations');
const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort();
const sqlOf = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
const fileFor = (prefix: string) => files.find((name) => name.startsWith(prefix))!;

let db: InstanceType<typeof DatabaseSync>;
const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...(params as Parameters<StatementSync['run']>));
const one = <T>(sql: string, ...params: unknown[]) => db.prepare(sql).get(...(params as Parameters<StatementSync['get']>)) as T;
const all = <T>(sql: string, ...params: unknown[]) => db.prepare(sql).all(...(params as Parameters<StatementSync['all']>)) as T[];

function fresh(upTo?: string) {
	db = new DatabaseSync(':memory:');
	db.exec('PRAGMA foreign_keys = ON;');
	for (const file of files.filter((name) => !upTo || name < upTo)) db.exec(sqlOf(file));
}

/** A production-shaped world at schema 0027: reviewers with every kind of
 * responsibility link, decided and pending rounds, an allocation history. */
function seedLegacyWorld() {
	run("INSERT INTO users(id,email,name,created_at) VALUES('a','a@test','Alice',0),('b','b@test','Budi',0),('c','c@test','Citra',0),('d','d@test','Dewi',0),('e','e@test','Eko',0)");
	run("INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0),(2,'two','Two',0)");
	run(`INSERT INTO roles(id,org_id,name,permissions) VALUES
	 (1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]'),
	 (2,2,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]')`);
	run(`INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES
	 (1,1,'a',1,'alice',0),(2,1,'b',1,'budi',0),(3,1,'c',1,'citra',0),(4,1,'d',1,'dewi',0),(5,1,'e',1,'eko',0),(6,2,'a',2,'alice',0)`);
	run("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1),(2,2,'Main',6)");
	run(`INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES
	 (1,1,1,'2026-01-01','Coffee',-100,1,0,0),(2,1,1,'2026-01-02','Paper',-300,2,0,0),(3,2,2,'2026-01-03','Venue',-500,6,0,0)`);
	run(`INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at) VALUES
	 (1,1,'Coffee','expense','n',1,0,0),(2,1,'Supplies','expense','n',1,0,0),(3,2,'Venue','expense','n',6,0,0)`);
	run("INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,50,0),(1,1,2,50,0),(1,2,2,300,0),(2,3,3,500,0)");
	run("INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(1,2,0),(2,1,0),(3,6,0)");
	run("INSERT INTO purpose_responsible_history(purpose_id,membership_id,since) VALUES(1,3,0),(2,1,0)");
	run("INSERT INTO responsible_history(transaction_id,membership_id,since) VALUES(1,4,0),(1,1,0),(2,2,0),(3,6,0)");
	run("INSERT INTO transaction_splits(transaction_id,label,amount_minor,responsible_membership_id,created_at) VALUES(2,'half',150,5,0)");
	// Reallocation leaves the former purpose's members behind (snapshot trigger).
	run('DELETE FROM allocations WHERE transaction_id=2 AND purpose_id=2');
	run("INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,responsible_membership_id,created_at) VALUES(1,2,1,300,5,0)");
	run("INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,outcome,decided_at,decided_by_membership_id,note) VALUES('r-old',1,2,1,1,2,'approved',2,4,'ok')");
	run("INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES('r-open',2,3,1,1,6)");
}

const conflicts = () => all<Record<string, unknown>>('SELECT org_id,transaction_id,membership_id,reason,purpose_id FROM expense_review_conflicts ORDER BY org_id,transaction_id,membership_id,reason,purpose_id');
const requests = () => all<Record<string, unknown>>('SELECT * FROM expense_review_requests ORDER BY id');

describe('migrations 0028 and 0029 apply', () => {
	it('the claim migrations are numbered right after 0027', () => {
		expect(fileFor('0028')).toBe('0028_reimbursement_claims.sql');
		expect(fileFor('0029')).toBe('0029_claim_review_conflicts.sql');
	});

	it('from scratch, creating every claim object', () => {
		fresh();
		const names = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('table','view','index')").map((row) => row.name);
		for (const table of ['claims', 'claim_files', 'claim_messages', 'claim_events', 'claim_outbox', 'expense_review_claims']) expect(names).toContain(table);
		for (const index of ['claims_pool', 'claims_expiring', 'claims_org', 'claims_claimant', 'claims_dupe', 'claims_purpose', 'claim_files_of', 'claim_files_hash', 'claim_messages_of', 'claim_events_of', 'claim_outbox_due', 'purposes_claim']) expect(names).toContain(index);
		const columns = (table: string) => all<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => row.name);
		expect(columns('users')).toEqual(expect.arrayContaining(['payout_bank_name', 'payout_account_number', 'payout_account_holder', 'payout_updated_at']));
		expect(columns('purposes')).toContain('claim_id');
		expect(columns('expense_review_requests')).toEqual(expect.arrayContaining(['basis', 'transfer_fee_minor']));
		expect(all('PRAGMA foreign_key_check')).toEqual([]);
	});

	it('on top of the current schema, leaving existing rows and the conflict view untouched', () => {
		fresh('0028');
		seedLegacyWorld();
		const before = { conflicts: conflicts(), requests: requests(), counts: one<Record<string, number>>('SELECT (SELECT COUNT(*) FROM users) u,(SELECT COUNT(*) FROM purposes) p,(SELECT COUNT(*) FROM allocations) a,(SELECT COUNT(*) FROM transactions) t') };
		expect(before.conflicts.length).toBeGreaterThan(5);
		db.exec(sqlOf(fileFor('0028')));
		// 0028 is purely additive: it does not even touch the view.
		expect(conflicts()).toEqual(before.conflicts);
		db.exec(sqlOf(fileFor('0029')));
		expect(conflicts()).toEqual(before.conflicts);
		expect(one('SELECT (SELECT COUNT(*) FROM users) u,(SELECT COUNT(*) FROM purposes) p,(SELECT COUNT(*) FROM allocations) a,(SELECT COUNT(*) FROM transactions) t')).toEqual(before.counts);
		// Existing rounds are 'reviewer' rounds with no fee; nothing else changed.
		const after = requests();
		expect(after.map((row) => ({ ...row, basis: undefined, transfer_fee_minor: undefined }))).toEqual(before.requests.map((row) => ({ ...row, basis: undefined, transfer_fee_minor: undefined })));
		expect(after.every((row) => row.basis === 'reviewer' && row.transfer_fee_minor === 0)).toBe(true);
		expect(one<{ n: number }>('SELECT COUNT(*) n FROM purposes WHERE claim_id IS NOT NULL').n).toBe(0);
		expect(all('PRAGMA foreign_key_check')).toEqual([]);
	});

	it('0029 keeps the view columns the readers select', () => {
		fresh();
		expect(all<{ name: string }>('PRAGMA table_info(expense_review_conflicts)').map((row) => row.name)).toEqual(['org_id', 'transaction_id', 'membership_id', 'reason', 'purpose_id']);
	});

	it('no view statement exceeds D1\'s 5-term compound SELECT limit', () => {
		// node:sqlite allows 500 terms, so the SQLite tests alone would not catch this. Counts
		// top-level (column 0) compound operators; nested subselects have their own limit.
		for (const file of files) {
			for (const statement of sqlOf(file).split(/;\s*\n/).filter((text) => /^\s*CREATE VIEW/im.test(text))) {
				const compounds = (statement.match(/^(UNION|INTERSECT|EXCEPT)\b/gim) ?? []).length;
				expect(compounds + 1, `${file}: ${statement.slice(0, 60)}`).toBeLessThanOrEqual(5);
			}
		}
	});

	it('0029 is the only migration that drops anything', () => {
		for (const file of files.filter((name) => name >= '0028')) {
			const drops = sqlOf(file).split('\n').filter((line) => /^\s*DROP\s/i.test(line));
			expect(drops, file).toEqual(file.startsWith('0029') ? ['DROP VIEW expense_review_conflicts;'] : []);
		}
	});

	it('accepts the synthetic seed with its claim fixtures', () => {
		fresh();
		db.exec(readFileSync(join(ROOT, 'tests', 'fixtures', 'seed.sql'), 'utf8'));
		expect(all<{ id: number; org_id: number | null; status: string }>('SELECT id,org_id,status FROM claims ORDER BY id')).toEqual([
			{ id: 1, org_id: null, status: 'waiting' },
			{ id: 2, org_id: 1, status: 'changes_requested' }
		]);
		expect(one<{ n: number }>("SELECT COUNT(*) n FROM claim_files WHERE kind='receipt'").n).toBe(2);
	});
});

describe('claim table constraints', () => {
	beforeEach(() => {
		fresh();
		run("INSERT INTO users(id,email,name,created_at) VALUES('u1','u1@test','One',0),('u2','u2@test','Two',0)");
		run("INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'org','Org',0)");
		run(`INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'R','["ViewTransactions","ApproveTransactions"]')`);
		run("INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u2',1,'two',0)");
		run("INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at) VALUES(1,1,'P1','expense','',1,0,0),(2,1,'P2','expense','',1,0,0)");
	});
	const claim = (overrides: Record<string, unknown> = {}) => {
		const row = { claimant_user_id: 'u1', amount_minor: 1000, purchase_date: '2026-01-01', description: 'Snacks', status: 'waiting', org_id: null, purpose_id: null, submitted_at: 1, created_at: 1, updated_at: 1, ...overrides };
		const keys = Object.keys(row);
		return run(`INSERT INTO claims(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`, ...Object.values(row));
	};

	it('defaults a new claim to a waiting pool claim at revision 1', () => {
		claim();
		expect(one('SELECT status,org_id,revision,event_note,decision_note,mutation_token FROM claims')).toMatchObject({ status: 'waiting', org_id: null, revision: 1, event_note: '', decision_note: '', mutation_token: '' });
	});

	it('accepts every status vocabulary entry the TypeScript rules know', () => {
		for (const status of CLAIM_STATUSES) {
			const owned = status === 'approved' || status === 'paid' || status === 'changes_requested';
			expect(() => claim({ status, org_id: owned ? 1 : null }), status).not.toThrow();
		}
	});

	it('rejects bad amounts, descriptions and statuses', () => {
		expect(() => claim({ amount_minor: 0 })).toThrow(/CHECK/);
		expect(() => claim({ amount_minor: -5 })).toThrow(/CHECK/);
		expect(() => claim({ description: '   ' })).toThrow(/CHECK/);
		expect(() => claim({ description: 'x'.repeat(501) })).toThrow(/CHECK/);
		expect(() => claim({ description: 'x'.repeat(500) })).not.toThrow();
		expect(() => claim({ status: 'bogus' })).toThrow(/CHECK/);
	});

	it('requires an owning organization once a claim leaves the pool', () => {
		for (const status of ['changes_requested', 'approved', 'paid']) expect(() => claim({ status, org_id: null }), status).toThrow(/CHECK/);
	});

	it('allows a purpose only on approved or paid claims, one claim per purpose', () => {
		expect(() => claim({ status: 'waiting', org_id: 1, purpose_id: 1 })).toThrow(/CHECK/);
		claim({ status: 'approved', org_id: 1, purpose_id: 1 });
		expect(() => claim({ status: 'paid', org_id: 1, purpose_id: 1 })).toThrow(/UNIQUE/);
		expect(() => claim({ status: 'paid', org_id: 1, purpose_id: 2 })).not.toThrow();
	});

	it('links a purpose back to at most one claim and requires the claim to exist', () => {
		claim({ status: 'approved', org_id: 1, purpose_id: 1 });
		const claimId = one<{ id: number }>('SELECT id FROM claims').id;
		run('UPDATE purposes SET claim_id=? WHERE id=1', claimId);
		expect(() => run('UPDATE purposes SET claim_id=? WHERE id=2', claimId)).toThrow(/UNIQUE/);
		expect(() => run('UPDATE purposes SET claim_id=999 WHERE id=2')).toThrow(/FOREIGN KEY/);
		run('UPDATE purposes SET claim_id=NULL WHERE id=2');
	});

	it('requires a real claimant', () => {
		expect(() => claim({ claimant_user_id: 'nobody' })).toThrow(/FOREIGN KEY/);
	});

	it('stores files of known kinds with unique object keys', () => {
		claim();
		const file = (key: string, kind = 'receipt') => run("INSERT INTO claim_files(claim_id,kind,r2_key,sha256,filename,content_type,size_bytes,uploaded_by_user_id,created_at) VALUES(1,?,?,'h','r.jpg','image/jpeg',10,'u1',1)", kind, key);
		file('claims/1/a');
		file('claims/1/b', 'transfer_proof');
		expect(() => file('claims/1/a')).toThrow(/UNIQUE/);
		expect(() => file('claims/1/c', 'evidence')).toThrow(/CHECK/);
	});

	it('guards review rounds: basis vocabulary and the Rp 6,500 fee ceiling', () => {
		run("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1)");
		run("INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,created_at,updated_at) VALUES(1,1,1,'2026-01-01','Payout',-1000,0,0)");
		const insert = (id: string, revision: number, basis: unknown, fee: unknown) =>
			run('INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,invalidated_at,basis,transfer_fee_minor) VALUES(?,1,1,?,1,1,1,?,?)', id, revision, basis, fee);
		expect(CLAIM_TRANSFER_FEE_MAX_MINOR).toBe(650000);
		insert('ok-0', 1, 'claims', 0);
		insert('ok-max', 2, 'claims', 650000);
		expect(() => insert('over', 3, 'claims', 650001)).toThrow(/CHECK/);
		expect(() => insert('neg', 4, 'claims', -1)).toThrow(/CHECK/);
		expect(() => insert('bad', 5, 'other', 0)).toThrow(/CHECK/);
		run("INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,invalidated_at) VALUES('plain',1,1,6,1,1,1)");
		expect(one('SELECT basis,transfer_fee_minor FROM expense_review_requests WHERE id=?', 'plain')).toEqual({ basis: 'reviewer', transfer_fee_minor: 0 });
	});

	it('links rounds to the claims they relied on, once each', () => {
		claim();
		run("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1)");
		run("INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,created_at,updated_at) VALUES(1,1,1,'2026-01-01','Payout',-1000,0,0)");
		run("INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,basis) VALUES('rq',1,1,1,1,1,'claims')");
		run("INSERT INTO expense_review_claims(request_id,claim_id) VALUES('rq',1)");
		expect(() => run("INSERT INTO expense_review_claims(request_id,claim_id) VALUES('rq',1)")).toThrow(/UNIQUE/);
		expect(() => run("INSERT INTO expense_review_claims(request_id,claim_id) VALUES('missing',1)")).toThrow(/FOREIGN KEY/);
		expect(() => run("INSERT INTO expense_review_claims(request_id,claim_id) VALUES('rq',77)")).toThrow(/FOREIGN KEY/);
	});

	it('supports the pool, claimant, expiry and duplicate queries through their indexes', () => {
		const plan = (sql: string) => all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).map((row) => row.detail).join(' | ');
		expect(plan("SELECT id FROM claims WHERE org_id IS NULL AND status='waiting' ORDER BY submitted_at")).toContain('claims_pool');
		expect(plan("SELECT id FROM claims WHERE claimant_user_id='u1' AND status IN ('waiting','changes_requested')")).toContain('claims_claimant');
		expect(plan("SELECT id FROM claims WHERE expires_at IS NOT NULL AND expires_at <= 5")).toContain('claims_expiring');
		expect(plan("SELECT id FROM claims WHERE org_id=1 AND status='approved'")).toContain('claims_org');
		expect(plan("SELECT id FROM claims WHERE claimant_user_id='u1' AND amount_minor=1 AND purchase_date='2026-01-01'")).toContain('claims_dupe');
		expect(plan("SELECT id FROM claim_files WHERE sha256='h' AND kind='receipt'")).toContain('claim_files_hash');
		expect(plan("SELECT id FROM claim_files WHERE claim_id=1 AND kind='receipt' AND superseded=0")).toContain('claim_files_of');
		expect(plan('SELECT id FROM claims WHERE purpose_id=1')).toContain('claims_purpose');
	});
});

describe('claimant exclusion in the rebuilt conflict view (0029)', () => {
	/** Org 1: budi (approver of the claim, responsible for the claim purpose),
	 * carol (claimant AND member), dewi (uninvolved member). Org 2 holds a
	 * membership for carol's user too. Eko is a claimant who is not a member. */
	function claimWorld() {
		fresh();
		run("INSERT INTO users(id,email,name,created_at) VALUES('b','b@test','Budi',0),('c','c@test','Carol',0),('d','d@test','Dewi',0),('e','e@test','Eko',0)");
		run("INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0),(2,'two','Two',0)");
		run(`INSERT INTO roles(id,org_id,name,permissions) VALUES
		 (1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]'),
		 (2,2,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]')`);
		run(`INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES
		 (1,1,'b',1,'budi',0),(2,1,'c',1,'carol',0),(3,1,'d',1,'dewi',0),(4,2,'c',2,'carol',0)`);
		run("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1),(2,2,'Main',4)");
		run(`INSERT INTO claims(id,claimant_user_id,amount_minor,purchase_date,description,status,org_id,decided_by_membership_id,decided_at,submitted_at,created_at,updated_at)
		 VALUES(1,'c',1000,'2026-01-01','Snacks','approved',1,1,1,1,1,1),(2,'e',2000,'2026-01-01','Printing','approved',1,1,1,1,1,1)`);
		run("INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,claim_id,created_at,updated_at) VALUES(1,1,'Snacks','expense','n',1,1,0,0),(2,1,'Printing','expense','n',1,2,0,0),(3,1,'Plain','expense','n',3,NULL,0,0)");
		run('UPDATE claims SET purpose_id=1 WHERE id=1');
		run('UPDATE claims SET purpose_id=2 WHERE id=2');
		run("INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(1,1,0),(2,1,0),(3,3,0)");
		run(`INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES
		 (1,1,1,'2026-01-02','Payout to Carol',-1000,3,0,0),(2,1,1,'2026-01-03','Payout to Eko',-2000,3,0,0),(3,1,1,'2026-01-04','Plain',-300,1,0,0)`);
		run("INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,1000,0),(1,2,2,2000,0),(1,3,3,300,0)");
	}
	const rows = (transactionId: number) => conflicts().filter((row) => row.transaction_id === transactionId).map((row) => `${row.membership_id}:${row.reason}`);

	it('excludes a claimant who is a member from the payout of their own claim', () => {
		claimWorld();
		expect(rows(1)).toContain('2:claimant_of_claim_purpose');
		expect(one('SELECT purpose_id FROM expense_review_conflicts WHERE transaction_id=1 AND membership_id=2')).toEqual({ purpose_id: 1 });
	});

	it('keeps every pre-existing exclusion: the claim approver, the responsible, the claim purpose members', () => {
		claimWorld();
		expect(rows(1)).toEqual(expect.arrayContaining(['1:responsible_for_purpose', '3:responsible_for_transaction']));
		expect(rows(3)).toEqual(expect.arrayContaining(['1:responsible_for_transaction', '3:responsible_for_purpose']));
	});

	it('does not exclude uninvolved members or the claimant from other expenses', () => {
		claimWorld();
		expect(rows(1).some((row) => row.startsWith('1:') || row.startsWith('3:'))).toBe(true);
		expect(rows(3).some((row) => row.startsWith('2:'))).toBe(false);
		expect(rows(2).some((row) => row.startsWith('2:'))).toBe(false);
		expect(conflicts().some((row) => row.reason === 'claimant_of_claim_purpose' && row.transaction_id !== 1)).toBe(false);
	});

	it('ignores a claimant with no membership in the organization, and memberships in other organizations', () => {
		claimWorld();
		// Eko has no membership: no new row. Carol's org 2 membership is not an org 1 conflict.
		expect(all('SELECT * FROM expense_review_conflicts WHERE membership_id=4')).toEqual([]);
		expect(rows(2).filter((row) => row.endsWith('claimant_of_claim_purpose'))).toEqual([]);
	});

	it('keeps excluding a claimant whose membership was later removed', () => {
		claimWorld();
		run('UPDATE memberships SET removed_at=5 WHERE id=2');
		expect(rows(1)).toContain('2:claimant_of_claim_purpose');
	});

	it('stops once the allocation to the claim purpose is gone (nothing left to review)', () => {
		claimWorld();
		run('DELETE FROM allocations WHERE transaction_id=1');
		expect(rows(1).some((row) => row.endsWith('claimant_of_claim_purpose'))).toBe(false);
	});

	it('keeps the claimant out of the eligible reviewers through the review service', async () => {
		claimWorld();
		run("INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES('rq-1',1,1,1,1,3)");
		const review = await expenseReview(wrapSqlite(db), 1, 1, [2]);
		expect(review.eligibleReviewers.map((reviewer) => reviewer.membershipId)).toEqual([]);
		expect(review.excludedReviewers.map((reviewer) => reviewer.membershipId).sort()).toEqual([1, 2, 3]);
		expect(review.viewerCanDecide).toBe(false);
		// Citra the claimant is excluded; an unrelated third member stays eligible on the plain expense.
		expect((await expenseReview(wrapSqlite(db), 1, 3, [2])).state).toBe('needs_details');
	});
});

describe('claim rules (src/lib/claims.ts)', () => {
	it('caps open claims at 10', () => {
		expect(MAX_OPEN_CLAIMS).toBe(10);
		expect(canOpenAnotherClaim(9)).toBe(true);
		expect(canOpenAnotherClaim(10)).toBe(false);
	});

	it('only allows the documented transitions and treats paid and closed statuses as terminal', () => {
		expect(Object.keys(CLAIM_TRANSITIONS).sort()).toEqual([...CLAIM_STATUSES].sort());
		expect(canTransitionClaim('waiting', 'approved')).toBe(true);
		expect(canTransitionClaim('changes_requested', 'waiting')).toBe(true);
		expect(canTransitionClaim('approved', 'paid')).toBe(true);
		expect(canTransitionClaim('approved', 'declined')).toBe(true);
		expect(canTransitionClaim('paid', 'declined')).toBe(false);
		expect(canTransitionClaim('declined', 'waiting')).toBe(false);
		expect(canTransitionClaim('waiting', 'paid')).toBe(false);
		for (const status of ['paid', 'declined', 'expired', 'withdrawn'] as const) expect(CLAIM_TRANSITIONS[status]).toEqual([]);
		expect(CLAIM_STATUSES.filter(isOpenClaimStatus)).toEqual(['waiting', 'changes_requested']);
	});

	it('computes the 30-day expiry clocks', () => {
		expect(poolExpiresAtMs(0)).toBe(30 * 86_400_000);
		expect(changesExpiresAtMs(1000)).toBe(1000 + 30 * 86_400_000);
	});
});
