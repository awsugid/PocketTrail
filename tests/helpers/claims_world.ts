// A small world for the claim service tests: two organizations, every kind of member,
// claimants with and without a membership, an in-memory private bucket and a fixed clock.
import type { R2Bucket } from '../../src/lib/d1.ts';
import type { ClaimActor, ClaimsEnv } from '../../src/lib/server/claims/env';
import type { D1Database } from '../../src/lib/d1.ts';
import { testDatabase } from './sqlite';

export const DAY = 24 * 60 * 60 * 1000;
export const T0 = Date.UTC(2026, 11, 1, 3, 0, 0);

/** Magic-byte prefixes padded to a length. */
export const bytesOf = (kind: 'pdf' | 'png' | 'jpeg' | 'webp' | 'text', size = 64, salt = 0): Uint8Array => {
	const head: Record<string, number[]> = {
		pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
		png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
		jpeg: [0xff, 0xd8, 0xff],
		webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
		text: [0x68, 0x65, 0x6c, 0x6c, 0x6f]
	};
	const prefix = head[kind]!;
	const out = new Uint8Array(Math.max(size, prefix.length + 1));
	out.set(prefix);
	out[out.length - 1] = salt; // distinct bytes → distinct SHA-256
	return out;
};

export const receipt = (salt = 1, kind: 'pdf' | 'png' | 'jpeg' | 'webp' = 'jpeg') => ({ bytes: bytesOf(kind, 64, salt), filename: `struk-${salt}.${kind}` });

export function fakeBucket() {
	const objects = new Map<string, Uint8Array>();
	const bucket: R2Bucket = {
		async put(key, value) {
			objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer));
			return {};
		},
		async get(key) {
			const bytes = objects.get(key);
			return bytes ? { arrayBuffer: async () => bytes.buffer as ArrayBuffer } : null;
		},
		async delete(key) {
			objects.delete(key);
			return {};
		}
	};
	return { bucket, objects };
}

export const ROLES = {
	approver: '["ViewTransactions","CommentTransactions","DocumentTransactions","ApproveTransactions"]',
	docs: '["ViewTransactions","DocumentTransactions"]',
	viewer: '["ViewTransactions"]',
	explainer: '["ExplainOwnActions","ApproveTransactions"]',
	approveOnly: '["ApproveTransactions"]'
} as const;

/**
 * Users: c1 Citra (claimant, no membership), c2 Cahya (second claimant), mc Mira (claimant AND approver in org 1),
 * a1 Alice (approver in orgs 1 and 2), b1 Budi (approver org 1), d1 Dewi (docs member org 1), v1 Vino (viewer org 1),
 * x1 Xena (ExplainOwnActions org 1), i1 Indra (invited approver org 1), r1 Rani (removed approver org 1),
 * o1 Oka (approver org 2 only), z1 Zed (no membership, not a claimant), p1 Pam (approver without ViewTransactions, org 1).
 * Memberships: 1 Alice/org1, 2 Budi/org1, 3 Dewi/org1, 4 Vino/org1, 5 Xena/org1, 6 Indra/org1, 7 Rani/org1, 8 Mira/org1,
 * 9 Alice/org2, 10 Oka/org2, 11 Pam/org1.
 */
export function claimsWorld(start = T0) {
	const { db: raw, sqlite } = testDatabase();
	// node:sqlite is one connection and the shim's batch awaits between statements, so two concurrent
	// batches would nest BEGINs. D1 batches are atomic and ordered; serialize them the same way.
	let tail: Promise<unknown> = Promise.resolve();
	const db: D1Database = {
		prepare: (query) => raw.prepare(query),
		batch: (statements) => {
			const next = tail.then(() => raw.batch(statements as never));
			tail = next.catch(() => undefined);
			return next as never;
		}
	};
	const run = (sql: string, ...params: unknown[]) => {
		sqlite.prepare(sql).run(...(params as never[]));
	};
	run(`INSERT INTO users(id,email,name,picture,created_at) VALUES
	 ('c1','citra@gmail.com','Citra','https://lh3.googleusercontent.com/a/citra',0),('c2','cahya@yahoo.co.id','Cahya',NULL,0),('mc','mira@example.test','Mira',NULL,0),
	 ('a1','alice@example.test','Alice',NULL,0),('b1','budi@example.test','Budi',NULL,0),('d1','dewi@example.test','Dewi',NULL,0),('v1','vino@example.test','Vino',NULL,0),
	 ('x1','xena@example.test','Xena',NULL,0),('i1','indra@example.test','Indra',NULL,0),('r1','rani@example.test','Rani',NULL,0),
	 ('o1','oka@example.test','Oka',NULL,0),('z1','zed@example.test','Zed',NULL,0),('p1','pam@example.test','Pam',NULL,0)`);
	for (const id of ['c1', 'c2', 'mc']) {
		run('UPDATE users SET payout_bank_name=?2,payout_account_number=?3,payout_account_holder=?4,payout_updated_at=0 WHERE id=?1', id, 'BCA', `123-${id}`, `Holder ${id}`);
	}
	run("INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','Org One',0),(2,'two','Org Two',0)");
	run(
		`INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Approver',?1),(2,1,'Docs',?2),(3,1,'Viewer',?3),(4,1,'Explainer',?4),(5,2,'Approver',?1),(6,1,'ApproveOnly',?5)`,
		ROLES.approver, ROLES.docs, ROLES.viewer, ROLES.explainer, ROLES.approveOnly
	);
	run(`INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at,invited,removed_at) VALUES
	 (1,1,'a1',1,'alice',0,0,NULL),(2,1,'b1',1,'budi',0,0,NULL),(3,1,'d1',2,'dewi',0,0,NULL),(4,1,'v1',3,'vino',0,0,NULL),(5,1,'x1',4,'xena',0,0,NULL),
	 (6,1,'i1',1,'indra',0,1,NULL),(7,1,'r1',1,'rani',0,0,1),(8,1,'mc',1,'mira',0,0,NULL),(9,2,'a1',5,'alice',0,0,NULL),(10,2,'o1',5,'oka',0,0,NULL),(11,1,'p1',6,'pam',0,0,NULL)`);
	const { bucket, objects } = fakeBucket();
	let clock = start;
	const env: ClaimsEnv = { db, documents: bucket, now: () => clock };
	const actor = (userId: string): ClaimActor => ({ userId });
	const q = <T>(sql: string, ...params: unknown[]) => sqlite.prepare(sql).all(...(params as never[])) as T[];
	const one = <T>(sql: string, ...params: unknown[]) => sqlite.prepare(sql).get(...(params as never[])) as T;
	return {
		db,
		sqlite,
		env,
		objects,
		actor,
		run,
		q,
		one,
		setNow: (ms: number) => {
			clock = ms;
		},
		advance: (ms: number) => {
			clock += ms;
		},
		now: () => clock
	};
}

export type World = ReturnType<typeof claimsWorld>;

let nextSalt = 1;

/** Submits a default claim for `userId` and returns its id. */
export async function submit(world: World, userId = 'c1', overrides: Partial<{ amountMinor: number; purchaseDate: string; description: string; eventNote: string; salt: number }> = {}) {
	const { submitClaim } = await import('../../src/lib/server/claims/submit');
	const result = await submitClaim(world.env, world.actor(userId), {
		receipt: receipt(overrides.salt ?? nextSalt++),
		amountMinor: overrides.amountMinor ?? 5_000_000,
		purchaseDate: overrides.purchaseDate ?? '2026-11-28',
		description: overrides.description ?? 'Snacks for the meetup',
		eventNote: overrides.eventNote ?? 'Meetup Desember'
	});
	return result.claimId;
}
