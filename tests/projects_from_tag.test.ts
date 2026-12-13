// Projects S2: "create project from tag" preview and confirm, and the Project list filter, against the real migrations.
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import type { Permission } from '../src/lib/server/permissions';
import { createProjectFromTag, previewProjectFromTag, projectTagOptions } from '../src/lib/server/projects/from_tag';
import { createProject, listProjects, projectDetail, setPurposeProject } from '../src/lib/server/projects';
import { projectsOfPurposes } from '../src/lib/server/projects/links';
import { parseListFilters } from '../src/lib/server/list_filters';
import { filteredLedgerPage } from '../src/lib/server/ledger';
import { filteredPurposesPage } from '../src/lib/server/purposes';
import type { TxnCtx } from '../src/lib/server/txns';

function world(granted: Permission[] = ['ViewTransactions', 'ManagePurposes', 'ManageProjects']) {
	const { db, sqlite } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','one@example.test','One',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'a','A',1,0),(2,'b','B',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin','[]'),(20,2,'Admin','[]')");
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'one',0),(2,2,'u1',20,'one',0)");
	run("INSERT INTO pockets (id, org_id, name, opening_balance_minor, owner_membership_id) VALUES (1,1,'Main',0,1),(2,2,'Main',0,2)");
	const ctx = {
		user: { id: 'u1' }, db, env: {}, org: { id: 1, slug: 'a', name: 'A' },
		memberRows: [{ id: 1, org_id: 1, user_id: 'u1', role_id: 10, handle: 'one', created_at: 0, removed_at: null, invited: 0, name: 'One', email: 'one@example.test' }],
		roleRows: [], can: (p: Permission) => granted.includes(p)
	} as unknown as TxnCtx;
	const purpose = (name: string, kind: 'income' | 'expense', org = 1) => {
		run('INSERT INTO purposes (org_id,name,kind,created_by_membership_id,created_at,updated_at) VALUES (?1,?2,?3,?1,0,0)', org, name, kind);
		return (sqlite.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id;
	};
	const txn = (id: number, amount: number, org = 1) =>
		run("INSERT INTO transactions (id,org_id,pocket_id,bank_id,txn_date,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES (?1,?2,?2,?3,'2026-01-01',?4,?2,'pending',0,0)", id, org, `B${id}`, amount);
	const allocate = (purposeId: number, txnId: number, amount: number, org = 1) =>
		run('INSERT INTO allocations (org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES (?1,?2,?3,?4,0)', org, purposeId, txnId, amount);
	const tag = (id: number, name: string, txns: number[], org = 1) => {
		run('INSERT INTO tags (id,org_id,name) VALUES (?1,?2,?3)', id, org, name);
		for (const t of txns) run('INSERT INTO transaction_tags (org_id,transaction_id,tag_id) VALUES (?1,?2,?3)', org, t, id);
	};
	return { db, ctx, purpose, txn, allocate, tag };
}

const rejects = async (promise: Promise<unknown>, status: number) => {
	try {
		await promise;
	} catch (cause) {
		expect(isHttpError(cause) && cause.status).toBe(status);
		return;
	}
	throw new Error('expected rejection');
};

/** Tag "Camp" on transactions 1 and 2. Lodging gets money from both tagged and an untagged txn 3. */
function camp() {
	const w = world();
	const lodging = w.purpose('Lodging', 'expense');
	const tickets = w.purpose('Tickets', 'income');
	const other = w.purpose('Office rent', 'expense');
	w.txn(1, -50000); w.txn(2, 80000); w.txn(3, -20000); w.txn(4, -9000);
	w.allocate(lodging, 1, 50000); w.allocate(tickets, 2, 80000); w.allocate(lodging, 3, 20000); w.allocate(other, 4, 9000);
	w.tag(1, 'Camp', [1, 2]);
	return { ...w, lodging, tickets, other };
}

describe('create project from tag', () => {
	it('previews tagged purposes with the untagged money they also carry, leaving unrelated purposes out', async () => {
		const w = camp();
		const preview = await previewProjectFromTag(w.ctx, 1);
		expect(preview.tag).toEqual({ id: 1, name: 'Camp' });
		expect(preview.lines.map((l) => [l.name, l.kind, l.taggedMinor, l.untaggedMinor, l.willMove])).toEqual([
			['Tickets', 'income', 80000, 0, true],
			['Lodging', 'expense', 50000, 20000, true]
		]);
		expect(preview).toMatchObject({ moveCount: 2, skipCount: 0 });
		expect(await listProjects(w.ctx)).toEqual([]);
	});

	it('lists purposes already in another project and skips them on confirm', async () => {
		const w = camp();
		const existing = await createProject(w.ctx, { name: 'Old camp' });
		await setPurposeProject(w.ctx, w.lodging, existing);
		const preview = await previewProjectFromTag(w.ctx, 1);
		const lodging = preview.lines.find((l) => l.name === 'Lodging')!;
		expect(lodging).toMatchObject({ willMove: false, currentProjectId: existing, currentProjectName: 'Old camp' });
		expect(preview).toMatchObject({ moveCount: 1, skipCount: 1 });

		const result = await createProjectFromTag(w.ctx, 1, 'Camp 2026');
		expect(result).toMatchObject({ moved: 1, skipped: 1 });
		const detail = await projectDetail(w.ctx, result.projectId);
		expect(detail.purposes.map((l) => l.name)).toEqual(['Tickets']);
		expect(detail).toMatchObject({ moneyInMinor: 80000, moneyOutMinor: 0, netMinor: 80000 });
		expect((await projectsOfPurposes(w.ctx, [w.lodging]))[w.lodging]?.name).toBe('Old camp');
	});

	it('confirm moves every movable purpose with their full allocated amounts and audits the moves', async () => {
		const w = camp();
		const { projectId } = await createProjectFromTag(w.ctx, 1, 'Camp 2026');
		const detail = await projectDetail(w.ctx, projectId);
		expect(detail.purposes.map((l) => [l.name, l.recordedMinor])).toEqual([['Tickets', 80000], ['Lodging', 70000]]);
		expect(detail).toMatchObject({ moneyInMinor: 80000, moneyOutMinor: 70000, netMinor: 10000 });
		const audits = await w.db.prepare("SELECT count(*) AS n FROM audit_events WHERE action = 'project.purpose_moved'").first<{ n: number }>();
		expect(audits?.n).toBe(2);
	});

	it('needs ManageProjects, a tag of this organization, a free name and something to move', async () => {
		const w = camp();
		const viewer = { ...w.ctx, can: (p: Permission) => p === 'ViewTransactions' } as TxnCtx;
		await rejects(previewProjectFromTag(viewer, 1), 403);
		await rejects(createProjectFromTag(viewer, 1, 'X'), 403);
		await rejects(projectTagOptions(viewer), 403);
		w.tag(9, 'Elsewhere', [], 2);
		await rejects(previewProjectFromTag(w.ctx, 9), 400);
		await rejects(createProjectFromTag(w.ctx, 1, '   '), 400);
		await createProject(w.ctx, { name: 'Taken' });
		await rejects(createProjectFromTag(w.ctx, 1, 'taken'), 400);
		expect(await w.db.prepare('SELECT count(*) AS n FROM purposes WHERE project_id IS NOT NULL').first<{ n: number }>()).toEqual({ n: 0 });
		// All purposes already moved: nothing left to create a project from.
		await createProjectFromTag(w.ctx, 1, 'Camp 2026');
		await rejects(createProjectFromTag(w.ctx, 1, 'Camp again'), 400);
	});

	it('offers only tags that are used on transactions', async () => {
		const w = camp();
		w.tag(2, 'Unused', []);
		expect(await projectTagOptions(w.ctx)).toEqual([{ id: 1, name: 'Camp', transactionCount: 2 }]);
	});
});

describe('Project list filter', () => {
	it('parses repeated, validated project ids', () => {
		expect(parseListFilters(new URLSearchParams('project=3&project=3&project=x&project=-1&project=4')).project).toEqual([3, 4]);
		expect(parseListFilters(new URLSearchParams('')).project).toEqual([]);
	});

	it('keeps transactions with any allocation to a purpose of the project, and purposes of the project', async () => {
		const w = camp();
		const a = await createProject(w.ctx, { name: 'Camp' });
		const b = await createProject(w.ctx, { name: 'Other' });
		await setPurposeProject(w.ctx, w.lodging, a);
		await setPurposeProject(w.ctx, w.other, b);
		const viewer = { membershipIds: [1] };
		const ids = async (query: string) => (await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams(query)), viewer)).entries.map((t) => t.id).sort();
		expect(await ids(`project=${a}`)).toEqual([1, 3]);
		expect(await ids(`project=${b}`)).toEqual([4]);
		expect(await ids(`project=${a}&project=${b}`)).toEqual([1, 3, 4]);
		expect(await ids(`project=${a}&purpose=${w.tickets}`)).toEqual([]);
		expect(await ids('')).toEqual([1, 2, 3, 4]);

		const page = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams(`project=${a}`)), viewer);
		expect(page.projectOptions).toEqual([{ id: b, name: 'Other' }, { id: a, name: 'Camp' }].sort((x, y) => x.name.localeCompare(y.name)));
		

		const purposes = await filteredPurposesPage(w.ctx, parseListFilters(new URLSearchParams(`project=${a}`)));
		expect(purposes.entries.map((p) => [p.name, purposes.projectOfPurpose[p.id]?.name])).toEqual([['Lodging', 'Camp']]);
		expect((await filteredPurposesPage(w.ctx, parseListFilters(new URLSearchParams('')))).entries).toHaveLength(3);
	});

	it('does not leak another organization\'s projects into the options', async () => {
		const w = camp();
		w.db.prepare("INSERT INTO projects (org_id,name,notes,created_by_membership_id,created_at,updated_at) VALUES (2,'Secret','',2,0,0)").run();
		const page = await filteredLedgerPage(w.db, 1, parseListFilters(new URLSearchParams('')), { membershipIds: [1] });
		expect(page.projectOptions).toEqual([]);
	});
});
