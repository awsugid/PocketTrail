// Projects S1: permission dependency, migration grants, project service (totals, moves, access)
// and the ticketing token envelope, against the real migrations via the SQLite D1 shim.
import { readTicketingToken } from '../src/lib/server/projects/ticketing';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import { normalizePermissions, parseRolePermissions, type Permission } from '../src/lib/server/permissions';
import { permissionBundle } from '../src/lib/server/settings';
import {
	createProject, createProjectPurpose, deleteProject, listProjects, projectDetail, removeTicketingConnection, saveTicketingConnection,
	setPurposeExpected, setPurposeProject, ticketingConnection, encryptToken, decryptToken, updateProject
} from '../src/lib/server/projects';
import type { TxnCtx } from '../src/lib/server/txns';

const SECRET = 'test-secret-test-secret-test-secret-0123';
const TOKEN = 'pretix-token-AbCdEf0123456789';

function world(granted: Permission[] = ['ViewTransactions', 'ManagePurposes', 'ManageProjects'], orgId = 1) {
	const { db, sqlite } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','one@example.test','One',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'a','A',1,0),(2,'b','B',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin','[]'),(20,2,'Admin','[]')");
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'one',0),(2,2,'u1',20,'one',0)");
	run("INSERT INTO pockets (id, org_id, name, opening_balance_minor, owner_membership_id) VALUES (1,1,'Main',0,1),(2,2,'Main',0,2)");
	const ctxFor = (org: number, can: (p: Permission) => boolean): TxnCtx =>
		({
			user: { id: 'u1' }, db, env: { SECRET_SESSION_KEY: SECRET },
			org: { id: org, slug: org === 1 ? 'a' : 'b', name: 'X' },
			memberRows: [{ id: org, org_id: org, user_id: 'u1', role_id: org * 10, handle: 'one', created_at: 0, removed_at: null, invited: 0, name: 'One', email: 'one@example.test' }],
			roleRows: [], can
		}) as unknown as TxnCtx;
	const ctx = ctxFor(orgId, (p) => granted.includes(p));
	const purpose = (org: number, name: string, kind: 'income' | 'expense') => {
		run('INSERT INTO purposes (org_id,name,kind,created_by_membership_id,created_at,updated_at) VALUES (?1,?2,?3,?4,0,0)', org, name, kind, org);
		return (sqlite.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id;
	};
	const txn = (id: number, org: number, amount: number) =>
		run("INSERT INTO transactions (id,org_id,pocket_id,bank_id,txn_date,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES (?1,?2,?2,?3,'2026-01-01',?4,?2,'pending',0,0)", id, org, `B${id}`, amount);
	const allocate = (purposeId: number, txnId: number, org: number, amount: number) =>
		run('INSERT INTO allocations (org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES (?1,?2,?3,?4,0)', org, purposeId, txnId, amount);
	return { db, sqlite, run, ctx, ctxFor, purpose, txn, allocate };
}

const denied = async (promise: Promise<unknown>, status = 403) => {
	try {
		await promise;
	} catch (cause) {
		expect(isHttpError(cause) && cause.status).toBe(status);
		return;
	}
	throw new Error('expected rejection');
};

describe('permission dependency', () => {
	it('granting ManageProjects adds ManagePurposes', () => {
		expect([...normalizePermissions(['ViewTransactions', 'ManageProjects'], [])].sort()).toEqual(['ManageProjects', 'ManagePurposes', 'ViewTransactions']);
	});
	it('removing ManagePurposes drops ManageProjects', () => {
		const next = normalizePermissions(['ViewTransactions', 'ManageProjects'], ['ViewTransactions', 'ManagePurposes', 'ManageProjects']);
		expect([...next]).toEqual(['ViewTransactions']);
	});
	it('the role save path applies it', () => {
		const form = new FormData();
		for (const p of ['ViewTransactions', 'ManageProjects']) form.append('perm:3', p);
		expect(parseRolePermissions(permissionBundle(form, 'perm:3', [])).has('ManagePurposes')).toBe(true);
		expect(JSON.parse(permissionBundle(form, 'perm:3', ['ViewTransactions', 'ManagePurposes', 'ManageProjects']))).toEqual(['ViewTransactions']);
	});
});

describe('migration grants', () => {
	it('adds ManagePurposes to DocumentTransactions roles and ManageProjects (+ManagePurposes) to ManageRoles roles', () => {
		const sqlite = new DatabaseSync(':memory:');
		sqlite.exec('PRAGMA foreign_keys=OFF');
		const dir = new URL('../migrations/', import.meta.url);
		const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
		for (const f of files.filter((n) => n < '0031')) sqlite.exec(readFileSync(new URL(f, dir), 'utf8'));
		sqlite.exec("INSERT INTO organizations (id, slug, name, created_at) VALUES (1,'a','A',0)");
		const insert = sqlite.prepare('INSERT INTO roles (org_id,name,permissions) VALUES (1,?,?)');
		insert.run('doc', '["ViewTransactions","DocumentTransactions"]');
		insert.run('roles', '["ViewTransactions","ManageRoles"]');
		insert.run('view', '["ViewTransactions"]');
		insert.run('already', '["ViewTransactions","DocumentTransactions","ManagePurposes"]');
		const tpl = sqlite.prepare('INSERT INTO role_templates (name,permissions) VALUES (?,?)');
		tpl.run('Documenter', '["ViewTransactions","DocumentTransactions"]');
		tpl.run('Admin', '["ViewTransactions","ManageRoles"]');
		tpl.run('Viewer', '["ViewTransactions"]');
		for (const f of files.filter((n) => n >= '0031')) sqlite.exec(readFileSync(new URL(f, dir), 'utf8'));
		// Re-running the template migration changes nothing (idempotent).
		sqlite.exec(readFileSync(new URL('0033_role_template_projects.sql', dir), 'utf8'));
		// A new organization stamped from the templates (platform.ts) gets the grants.
		sqlite.exec("INSERT INTO organizations (id, slug, name, created_at) VALUES (2,'b','B',0)");
		sqlite.exec('INSERT INTO roles(org_id,name,permissions) SELECT 2,name,permissions FROM role_templates');
		const stamped = (name: string) => JSON.parse((sqlite.prepare('SELECT permissions FROM roles WHERE org_id=2 AND name=?').get(name) as { permissions: string }).permissions) as string[];
		expect(stamped('Documenter')).toEqual(['ViewTransactions', 'DocumentTransactions', 'ManagePurposes']);
		expect(stamped('Admin')).toEqual(['ViewTransactions', 'ManageRoles', 'ManagePurposes', 'ManageProjects']);
		expect(stamped('Viewer')).toEqual(['ViewTransactions']);
		const perms = (name: string) => JSON.parse((sqlite.prepare('SELECT permissions FROM roles WHERE name=?').get(name) as { permissions: string }).permissions) as string[];
		expect(perms('doc')).toContain('ManagePurposes');
		expect(perms('doc')).not.toContain('ManageProjects');
		expect(perms('roles')).toEqual(expect.arrayContaining(['ManagePurposes', 'ManageProjects']));
		expect(perms('view')).toEqual(['ViewTransactions']);
		expect(perms('already').filter((p) => p === 'ManagePurposes')).toHaveLength(1);
	});
});

describe('project totals', () => {
	it('sums allocations by purpose kind; a split transaction counts per project', async () => {
		const w = world();
		const a = await createProject(w.ctx, { name: 'Meetup' });
		const b = await createProject(w.ctx, { name: 'Website' });
		const fee = w.purpose(1, 'Fee', 'income');
		const food = w.purpose(1, 'Food', 'expense');
		const hosting = w.purpose(1, 'Hosting', 'expense');
		w.txn(1, 1, 5000); w.txn(2, 1, -1000); w.txn(3, 1, -900);
		w.allocate(fee, 1, 1, 5000);
		w.allocate(food, 2, 1, 600); // transaction 2 (1000) split across two projects
		w.allocate(hosting, 2, 1, 400);
		w.allocate(food, 3, 1, 900);
		await setPurposeProject(w.ctx, fee, a); await setPurposeProject(w.ctx, food, a); await setPurposeProject(w.ctx, hosting, b);
		const da = await projectDetail(w.ctx, a);
		expect(da).toMatchObject({ moneyInMinor: 5000, moneyOutMinor: 1500, netMinor: 3500 });
		const db_ = await projectDetail(w.ctx, b);
		expect(db_).toMatchObject({ moneyInMinor: 0, moneyOutMinor: 400, netMinor: -400 });
		const list = await listProjects(w.ctx);
		expect(list.find((p) => p.id === a)).toMatchObject({ moneyInMinor: 5000, moneyOutMinor: 1500, purposeCount: 2, pretixEventSlug: null, pretixCheckinListId: null, syncedAt: null, ticketsSold: null, expectedCollectedMinor: null, expectedRefundMinor: null });
	});
	it('createProjectPurpose attaches a new purpose and assigns the acting member as responsible', async () => {
		const w = world();
		const id = await createProject(w.ctx, { name: 'Meetup' });
		const pid = await createProjectPurpose(w.ctx, id, { name: 'Snacks', kind: 'expense', expectedMinor: 50_000_00 });
		const detail = await projectDetail(w.ctx, id);
		expect(detail.purposes.map((p) => [p.purposeId, p.name, p.kind, p.expectedMinor])).toEqual([[pid, 'Snacks', 'expense', 50_000_00]]);
		expect(w.sqlite.prepare('SELECT membership_id FROM purpose_responsibles WHERE purpose_id = ?').all(pid)).toEqual([{ membership_id: 1 }]);
		expect(w.sqlite.prepare('SELECT membership_id FROM purpose_responsible_history WHERE purpose_id = ?').all(pid)).toEqual([{ membership_id: 1 }]);
		await denied(createProjectPurpose(w.ctx, id, { name: 'snacks', kind: 'expense', expectedMinor: 50_000_00 }), 400);
		await denied(createProjectPurpose(w.ctx, id, { name: '  ', kind: 'expense', expectedMinor: 50_000_00 }), 400);
		await denied(createProjectPurpose(w.ctx, id, { name: 'Other', kind: 'other', expectedMinor: 50_000_00 }), 400);
		await denied(createProjectPurpose(w.ctx, id, { name: 'MissingAmount', kind: 'expense' }), 400);
		await denied(createProjectPurpose(w.ctx, id, { name: 'ZeroAmount', kind: 'expense', expectedMinor: 0 }), 400);
		const viewer = world(['ViewTransactions', 'ManagePurposes']);
		await denied(createProjectPurpose(viewer.ctx, id, { name: 'NoPerm', kind: 'expense' }), 403);
	});
	it('project totals use recorded allocations when present and fall back to expected amounts when unallocated', async () => {
		const w = world();
		const id = await createProject(w.ctx, { name: 'Event', startDate: '2026-02-01' });
		const fee = w.purpose(1, 'Commitment fee', 'income');
		const refund = w.purpose(1, 'Refund fee', 'expense');
		w.txn(1, 1, 3000); w.allocate(fee, 1, 1, 3000);
		await setPurposeProject(w.ctx, fee, id);
		await setPurposeProject(w.ctx, refund, id);
		await setPurposeExpected(w.db, 1, fee, 5000, 'pretix', Date.UTC(2026, 0, 2));
		await setPurposeExpected(w.db, 1, refund, 1200, 'pretix', Date.UTC(2026, 0, 2));
		const d = await projectDetail(w.ctx, id);
		// fee has recorded allocations (3000), so actual recorded wins; refund has no allocations yet, so expected (1200) is counted.
		expect(d.moneyInMinor).toBe(3000);
		expect(d.moneyOutMinor).toBe(1200);
		expect(d.netMinor).toBe(1800);
		expect(d.recordedMoneyInMinor).toBe(3000);
		expect(d.recordedMoneyOutMinor).toBe(0);
		expect(d.recordedNetMinor).toBe(3000);
		expect(d.purposes.find((p) => p.purposeId === fee)).toMatchObject({ recordedMinor: 3000, expectedMinor: 5000, differenceMinor: -2000, expectedSource: 'pretix', expectedAt: '2026-01-02T00:00:00.000Z' });
		expect(d.startDate).toBe('2026-02-01');
	});
	it('delete detaches purposes and keeps allocations', async () => {
		const w = world();
		const id = await createProject(w.ctx, { name: 'Gone' });
		const p = w.purpose(1, 'P', 'expense'); w.txn(1, 1, -100); w.allocate(p, 1, 1, 100);
		await setPurposeProject(w.ctx, p, id);
		await deleteProject(w.ctx, id);
		expect(w.sqlite.prepare('SELECT project_id FROM purposes WHERE id=?').get(p)).toEqual({ project_id: null });
		expect(w.sqlite.prepare('SELECT count(*) AS n FROM allocations').get()).toEqual({ n: 1 });
		expect(w.sqlite.prepare("SELECT count(*) AS n FROM audit_events WHERE action LIKE 'project.%'").get()).toEqual({ n: 3 });
	});
});

describe('project access', () => {
	it('moving a purpose across organizations is rejected', async () => {
		const w = world();
		const other = w.purpose(2, 'Other org', 'expense');
		const id = await createProject(w.ctx, { name: 'Mine' });
		await denied(setPurposeProject(w.ctx, other, id), 404);
		const theirs = await createProject(w.ctxFor(2, () => true), { name: 'Theirs' });
		const mine = w.purpose(1, 'Mine', 'expense');
		await denied(setPurposeProject(w.ctx, mine, theirs), 400);
		await denied(projectDetail(w.ctx, theirs), 404);
	});
	it('is read-only without ManageProjects, and needs ViewTransactions to read', async () => {
		const w = world(['ViewTransactions']);
		const admin = world();
		const id = await createProject(admin.ctx, { name: 'P' });
		const p = admin.purpose(1, 'x', 'expense');
		void p;
		expect((await listProjects(w.ctx))).toEqual([]);
		await denied(createProject(w.ctx, { name: 'Nope' }));
		await denied(updateProject(w.ctx, id, { name: 'Nope' }));
		await denied(deleteProject(w.ctx, id));
		await denied(setPurposeProject(w.ctx, 1, null));
		await denied(saveTicketingConnection(w.ctx, { baseUrl: 'https://t.example.org', organizerSlug: 'o', token: TOKEN }));
		const none = world([]);
		await denied(listProjects(none.ctx));
		expect((await projectDetail(w.ctx, 1).catch((e) => e.status))).toBe(404);
	});
	it('validates names and dates', async () => {
		const w = world();
		await denied(createProject(w.ctx, { name: ' ' }), 400);
		await denied(createProject(w.ctx, { name: 'X', startDate: '2026-02-30' }), 400);
		await denied(createProject(w.ctx, { name: 'X', startDate: '2026-03-02', endDate: '2026-03-01' }), 400);
		await createProject(w.ctx, { name: 'Dup' });
		await denied(createProject(w.ctx, { name: 'dup' }), 400);
	});
});

async function setup0() {
	const w = world();
	await saveTicketingConnection(w.ctx, { baseUrl: 'https://tickets.example.org', organizerSlug: 'ug-jkt', token: TOKEN });
	return w;
}

describe('ticketing token', () => {
	it('needs a new token when the base URL or organizer changes, leaving the stored one untouched', async () => {
		const w = await setup0();
		const before = (w.sqlite.prepare('SELECT * FROM org_ticketing_connections').get()) as Record<string, unknown>;
		for (const input of [{ baseUrl: 'https://evil.example.net', organizerSlug: 'ug-jkt' }, { baseUrl: 'https://tickets.example.org', organizerSlug: 'other' }, { baseUrl: 'https://evil.example.net', organizerSlug: 'ug-jkt', token: '   ' }]) {
			const err = await saveTicketingConnection(w.ctx, input).catch((e) => e);
			expect(isHttpError(err) && err.status).toBe(400);
			expect(err.body.pretixKind).toBe('token_required_changed');
		}
		expect(w.sqlite.prepare('SELECT * FROM org_ticketing_connections').get()).toEqual(before);
		expect((await readTicketingToken(w.ctx))).toMatchObject({ baseUrl: 'https://tickets.example.org', token: TOKEN });
		await saveTicketingConnection(w.ctx, { baseUrl: 'https://evil.example.net', organizerSlug: 'ug-jkt', token: 'new-token' });
		expect((await readTicketingToken(w.ctx))?.token).toBe('new-token');
	});
	it('round-trips through AES-GCM with fresh IVs and fails on tamper or wrong key', async () => {
		const a = await encryptToken(SECRET, TOKEN);
		const b = await encryptToken(SECRET, TOKEN);
		expect(a).not.toBe(b);
		expect(a).not.toContain(TOKEN);
		expect(await decryptToken(SECRET, a)).toBe(TOKEN);
		await expect(decryptToken(SECRET + 'x', a)).rejects.toThrow();
		await expect(decryptToken(SECRET, a.slice(0, -2) + 'AA')).rejects.toThrow();
		await expect(encryptToken('short', TOKEN)).rejects.toThrow();
	});
	it('is stored encrypted, never returned or audited, and removable', async () => {
		const w = world();
		const view = await saveTicketingConnection(w.ctx, { baseUrl: 'https://tickets.example.org/', organizerSlug: 'ug-jkt', token: TOKEN });
		expect(JSON.stringify(view)).not.toContain(TOKEN);
		expect(view).toMatchObject({ baseUrl: 'https://tickets.example.org', organizerSlug: 'ug-jkt', tokenSet: true });
		expect(JSON.stringify(await ticketingConnection(w.ctx))).not.toContain(TOKEN);
		const stored = w.sqlite.prepare('SELECT token_encrypted FROM org_ticketing_connections').get() as { token_encrypted: string };
		expect(stored.token_encrypted).not.toContain(TOKEN);
		const audit = JSON.stringify(w.sqlite.prepare('SELECT * FROM audit_events').all());
		expect(audit).not.toContain(TOKEN);
		expect(audit).not.toContain(stored.token_encrypted);
		expect((await readTicketingToken(w.ctx))?.token).toBe(TOKEN);
		// A blank token keeps the stored one only while the destination is unchanged.
		await saveTicketingConnection(w.ctx, { baseUrl: 'https://tickets.example.org', organizerSlug: 'ug-jkt' });
		expect((await readTicketingToken(w.ctx))?.token).toBe(TOKEN);
		await removeTicketingConnection(w.ctx);
		expect(await ticketingConnection(w.ctx)).toBeNull();
		await denied(saveTicketingConnection(w.ctx, { baseUrl: 'https://t.example.org', organizerSlug: 'o' }), 400);
		await denied(saveTicketingConnection(w.ctx, { baseUrl: 'http://t.example.org', organizerSlug: 'o', token: TOKEN }), 400);
	});
});
