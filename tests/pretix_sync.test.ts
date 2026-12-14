// Projects S3a: Pretix client + ticket sync against the SQLite D1 shim and a fake fetch.
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import type { Permission } from '../src/lib/server/permissions';
import type { TxnCtx } from '../src/lib/server/txns';
import {
	applyManualTicketFigures, createProject, priceToMinor, pretixClient, saveTicketingConnection, setPurposeProject, syncProjectFromPretix, updateProject
} from '../src/lib/server/projects';

const SECRET = 'test-secret-test-secret-test-secret-0123';
const TOKEN = 'pretix-token-AbCdEf0123456789';
const BASE = 'https://tickets.example.test';

function world(granted: Permission[] = ['ViewTransactions', 'ManagePurposes', 'ManageProjects']) {
	const { db, sqlite } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','one@example.test','One',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'a','A',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin','[]')");
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'one',0)");
	const ctx = {
		user: { id: 'u1' }, db, env: { SECRET_SESSION_KEY: SECRET }, org: { id: 1, slug: 'a', name: 'X' },
		memberRows: [{ id: 1, org_id: 1, user_id: 'u1', role_id: 10, handle: 'one', created_at: 0, removed_at: null, invited: 0, name: 'One', email: 'one@example.test' }],
		roleRows: [], can: (p: Permission) => granted.includes(p)
	} as unknown as TxnCtx;
	return { db, sqlite, ctx };
}

interface Data { currency?: string; positions: { id: number; price: string }[]; checkins: { position: number; auto_checked_in: boolean }[] }
function fakeFetch(data: Data, seen: string[] = []): typeof fetch {
	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		seen.push(`${url.pathname}?${url.searchParams}`);
		expect((init?.headers as Record<string, string>).Authorization).toBe(`Token ${TOKEN}`);
		if (url.pathname.endsWith('/events/ev/')) return new Response(JSON.stringify({ currency: data.currency ?? 'IDR' }), { status: 200 });
		const rows = url.pathname.endsWith('/orderpositions/') ? data.positions : data.checkins;
		const size = 2; // small pages to exercise `next`
		const page = Number(url.searchParams.get('p') ?? '1');
		const slice = rows.slice((page - 1) * size, page * size);
		const nextUrl = new URL(url);
		nextUrl.searchParams.set('p', String(page + 1));
		const next = page * size < rows.length ? nextUrl.toString() : null;
		return new Response(JSON.stringify({ count: rows.length, next, results: slice }), { status: 200 });
	}) as typeof fetch;
}

async function setup(data: Data) {
	const w = world();
	await saveTicketingConnection(w.ctx, { baseUrl: BASE, organizerSlug: 'org', token: TOKEN });
	const id = await createProject(w.ctx, { name: 'Conf', pretixEventSlug: 'ev', pretixCheckinListId: 7 });
	return { ...w, id, fetch: fakeFetch(data) };
}
const DATA: Data = {
	positions: [
		{ id: 1, price: '100000.00' }, { id: 2, price: '100000.00' }, { id: 3, price: '0.00' }, { id: 4, price: '100000.00' }, { id: 5, price: '100000.00' }
	],
	// 1 scanned twice; 2 auto check-out; 9 is canceled/unpaid (not a paid position); 3 speaker (price 0)
	checkins: [{ position: 1, auto_checked_in: false }, { position: 1, auto_checked_in: false }, { position: 2, auto_checked_in: true }, { position: 9, auto_checked_in: false }, { position: 3, auto_checked_in: false }]
};
const expected = (w: { sqlite: { prepare: (s: string) => { all: () => unknown[] } } }) =>
	w.sqlite.prepare('SELECT name,kind,expected_minor,expected_source,project_id FROM purposes ORDER BY kind DESC').all() as { name: string; kind: string; expected_minor: number; expected_source: string; project_id: number }[];

describe('priceToMinor', () => {
	it('is exact and accepts negative adjustments', () => {
		expect(priceToMinor('100000.00')).toBe(10_000_000);
		expect(priceToMinor('-50000.00')).toBe(-5_000_000);
		expect(priceToMinor('-0.00')).toBe(0);
		expect(priceToMinor('0.10')).toBe(10);
		expect(priceToMinor('12.5')).toBe(1250);
		expect(priceToMinor('0.00')).toBe(0);
		expect(() => priceToMinor('abc')).toThrow();
	});
});

describe('syncProjectFromPretix', () => {
	it('sums paid positions, counts distinct manual exits of paid positions, creates two purposes', async () => {
		const w = await setup(DATA);
		const r = await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(r).toMatchObject({ collectedMinor: 40_000_000, refundOwedMinor: 10_000_000, paidTicketCount: 5, checkOutCount: 2 });
		expect(new Date(r.syncedAt).toISOString()).toBe(r.syncedAt);
		const rows = expected(w);
		expect(rows).toEqual([
			{ name: 'Commitment fee · Conf', kind: 'income', expected_minor: 40_000_000, expected_source: 'pretix', project_id: w.id },
			{ name: 'Refund commitment fee · Conf', kind: 'expense', expected_minor: 10_000_000, expected_source: 'pretix', project_id: w.id }
		]);
		expect(w.sqlite.prepare('SELECT synced_at FROM projects').get()).not.toEqual({ synced_at: null });
		const responsibles = w.sqlite.prepare('SELECT purpose_id, membership_id FROM purpose_responsibles ORDER BY purpose_id').all();
		expect(responsibles).toEqual([{ purpose_id: 1, membership_id: 1 }, { purpose_id: 2, membership_id: 1 }]);
	});

	it('re-sync overwrites and does not duplicate; renamed purposes are still found', async () => {
		const w = await setup(DATA);
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		w.sqlite.exec("UPDATE purposes SET name = 'Totally renamed ' || kind");
		const more = { ...DATA, checkins: [...DATA.checkins, { position: 4, auto_checked_in: false }] };
		const r = await syncProjectFromPretix(w.ctx, { fetch: fakeFetch(more) }, w.id);
		expect(r.refundOwedMinor).toBe(20_000_000);
		const rows = expected(w);
		expect(rows).toHaveLength(2);
		expect(rows.map((x) => x.expected_minor)).toEqual([40_000_000, 20_000_000]);
		expect(rows[0]?.name).toContain('renamed');
	});

	it('requests the documented filters', async () => {
		const w = await setup(DATA);
		const seen: string[] = [];
		await syncProjectFromPretix(w.ctx, { fetch: fakeFetch(DATA, seen) }, w.id);
		expect(seen.some((s) => s.includes('/api/v1/organizers/org/events/ev/orderpositions/') && s.includes('order__status=p'))).toBe(true);
		expect(seen.some((s) => s.includes('checkins/') && s.includes('type=exit') && s.includes('successful=true') && s.includes('list=7') && s.includes('auto_checked_in=false'))).toBe(true);
		expect(seen.filter((s) => s.includes('orderpositions')).length).toBe(3);
	});

	it('supports entry scans when a legacy event uses a separate Commitment Fee check-in list', async () => {
		const w = await setup(DATA);
		await updateProject(w.ctx, w.id, { name: 'Conf', pretixEventSlug: 'ev', pretixCheckinListId: 17, pretixCheckinType: 'entry' });
		const seen: string[] = [];
		const r = await syncProjectFromPretix(w.ctx, { fetch: fakeFetch(DATA, seen) }, w.id);
		expect(r).toMatchObject({ collectedMinor: 40_000_000, refundOwedMinor: 10_000_000, paidTicketCount: 5, checkOutCount: 2 });
		expect(seen.some((s) => s.includes('checkins/') && s.includes('type=entry') && s.includes('list=17'))).toBe(true);
	});

	it('denies without ManageProjects', async () => {
		const w = world(['ViewTransactions']);
		try {
			await syncProjectFromPretix(w.ctx, {}, 1);
			throw new Error('expected rejection');
		} catch (cause) {
			expect(isHttpError(cause) && cause.status).toBe(403);
		}
		await expect(applyManualTicketFigures(w.ctx, 1)).rejects.toMatchObject({ status: 403 });
	});

	it('401 message contains no token', async () => {
		const w = await setup(DATA);
		const fail = (async () => new Response('{}', { status: 401 })) as typeof fetch;
		const err = await syncProjectFromPretix(w.ctx, { fetch: fail }, w.id).catch((e) => e);
		expect(isHttpError(err) && err.status).toBe(400);
		expect(JSON.stringify(err.body)).not.toContain(TOKEN);
		expect(JSON.stringify(err.body)).toMatch(/401/);
	});

	it('requires the event link', async () => {
		const w = await setup(DATA);
		await updateProject(w.ctx, w.id, { name: 'Conf' });
		await expect(syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id)).rejects.toMatchObject({ status: 400 });
	});
});

describe('ticket_role', () => {
	const roles = (w: { sqlite: { prepare: (s: string) => { all: () => unknown[] } } }) =>
		w.sqlite.prepare('SELECT ticket_role, kind FROM purposes ORDER BY kind DESC').all() as { ticket_role: string | null; kind: string }[];

	it('marks the generated purposes by column and still keeps audit history', async () => {
		const w = await setup(DATA);
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(roles(w)).toEqual([{ ticket_role: 'collected', kind: 'income' }, { ticket_role: 'refund', kind: 'expense' }]);
		expect(w.sqlite.prepare("SELECT count(*) AS n FROM purpose_audit WHERE action = 'ticket_purpose'").get()).toEqual({ n: 2 });
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(w.sqlite.prepare("SELECT count(*) AS n FROM purpose_audit WHERE action = 'ticket_purpose'").get()).toEqual({ n: 2 });
	});

	it('finds renamed purposes by the column, not by marker rows', async () => {
		const w = await setup(DATA);
		await applyManualTicketFigures(w.ctx, w.id).catch(() => {});
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		w.sqlite.exec("DELETE FROM purpose_audit WHERE action = 'ticket_purpose'; UPDATE purposes SET name = 'Renamed ' || kind");
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(expected(w)).toHaveLength(2);
	});

	it('enforces one purpose per role in a project and clears the role when a purpose leaves', async () => {
		const w = await setup(DATA);
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(() => w.sqlite.exec("INSERT INTO purposes (org_id,name,kind,project_id,ticket_role,created_at) VALUES (1,'dup','income',1,'collected',0)")).toThrow();
		await setPurposeProject(w.ctx, 1, null);
		expect(roles(w).map((r) => r.ticket_role)).toEqual([null, 'refund']);
	});

	it('re-attaches a previously detached unattached ticket purpose on re-sync', async () => {
		const w = await setup(DATA);
		await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		await setPurposeProject(w.ctx, 1, null);
		await setPurposeProject(w.ctx, 2, null);
		const r = await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id);
		expect(r.collectedMinor).toBe(40_000_000);
		expect(r.refundOwedMinor).toBe(10_000_000);
		expect(expected(w)).toHaveLength(2);
		expect(expected(w).every((row) => row.project_id === w.id)).toBe(true);
		expect(roles(w)).toEqual([{ ticket_role: 'collected', kind: 'income' }, { ticket_role: 'refund', kind: 'expense' }]);
	});

	it('still refuses if a matching purpose belongs to another project', async () => {
		const w = await setup(DATA);
		const other = await createProject(w.ctx, { name: 'Other' });
		w.sqlite.exec(`INSERT INTO purposes (org_id,name,kind,project_id,created_by_membership_id,created_at,updated_at) VALUES (1,'Commitment fee · Conf','income',${other},1,0,0)`);
		await expect(syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id)).rejects.toMatchObject({ status: 400 });
	});
});

describe('client errors', () => {
	const cfg = (f: typeof fetch) => pretixClient({ baseUrl: BASE, organizerSlug: 'o', token: TOKEN, fetchImpl: f, sleep: async () => {} });
	it('retries a 429 once with Retry-After, then fails', async () => {
		let calls = 0;
		const ok = (async () => (++calls === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '1' } }) : new Response(JSON.stringify({ results: [{ id: 1, name: 'Main' }] })))) as typeof fetch;
		expect(await cfg(ok).checkinLists('e')).toEqual([{ id: 1, name: 'Main' }]);
		const never = (async () => new Response('', { status: 429 })) as typeof fetch;
		await expect(cfg(never).checkinLists('e')).rejects.toMatchObject({ kind: 'rate_limited' });
	});
	it('maps 403 and 404', async () => {
		await expect(cfg((async () => new Response('', { status: 403 })) as typeof fetch).paidPositions('e')).rejects.toMatchObject({ kind: 'forbidden' });
		await expect(cfg((async () => new Response('', { status: 404 })) as typeof fetch).paidPositions('e')).rejects.toMatchObject({ kind: 'not_found' });
	});
});

describe('fetch hardening', () => {
	const cfg = (f: typeof fetch, extra = {}) => pretixClient({ baseUrl: BASE, organizerSlug: 'o', token: TOKEN, fetchImpl: f, sleep: async () => {}, ...extra });
	it('does not follow redirects and never re-sends the token', async () => {
		const seen: { redirect?: string }[] = [];
		const redirecting = (async (_u: unknown, init?: RequestInit) => {
			seen.push({ redirect: init?.redirect });
			return new Response(null, { status: 302, headers: { Location: 'https://evil.example/x' } });
		}) as typeof fetch;
		await expect(cfg(redirecting).checkinLists('e')).rejects.toMatchObject({ kind: 'bad_response' });
		expect(seen).toEqual([{ redirect: 'manual' }]);
	});
	it('a request that outlives the timeout is a network error', async () => {
		const hanging = ((_u: unknown, init?: RequestInit) => new Promise((_r, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch;
		await expect(cfg(hanging, { timeoutMs: 20 }).checkinLists('e')).rejects.toMatchObject({ kind: 'network' });
	});
	it('stops at the page cap and at the overall deadline', async () => {
		const endless = (async (u: RequestInfo | URL) => new Response(JSON.stringify({ next: String(u), results: [] }))) as typeof fetch;
		await expect(cfg(endless, { maxPages: 3 }).checkinLists('e')).rejects.toMatchObject({ kind: 'bad_response' });
		await expect(cfg(endless, { deadlineMs: -1 }).checkinLists('e')).rejects.toMatchObject({ kind: 'network' });
	});
	it('upgrades same-host http pagination links to https while still blocking cross-host next links', async () => {
		const seen: string[] = [];
		const downgraded = (async (u: RequestInfo | URL) => {
			const s = String(u);
			seen.push(s);
			if (seen.length === 1) {
				return new Response(JSON.stringify({ next: 'http://tickets.example.test/api/v1/organizers/o/events/e/checkinlists/?page=2', results: [{ id: 1, name: 'A' }] }));
			}
			return new Response(JSON.stringify({ next: null, results: [{ id: 2, name: 'B' }] }));
		}) as typeof fetch;
		expect(await cfg(downgraded).checkinLists('e')).toEqual([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
		expect(seen[1]).toMatch(/^https:\/\/tickets\.example\.test\//);

		const crossHost = (async () => new Response(JSON.stringify({ next: 'https://evil.example/api/next', results: [] }))) as typeof fetch;
		await expect(cfg(crossHost).checkinLists('e')).rejects.toMatchObject({ kind: 'bad_response' });
	});
	it('retries a transient 503 once before failing', async () => {
		let calls = 0;
		const flaky = (async () => (++calls === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify({ results: [{ id: 1, name: 'Main' }] })))) as typeof fetch;
		expect(await cfg(flaky).checkinLists('e')).toEqual([{ id: 1, name: 'Main' }]);
		expect(calls).toBe(2);
	});
});

describe('currency', () => {
	it('refuses a non-IDR event before storing anything', async () => {
		const w = await setup({ ...DATA, currency: 'EUR' });
		const err = await syncProjectFromPretix(w.ctx, { fetch: w.fetch }, w.id).catch((e) => e);
		expect(isHttpError(err) && err.status).toBe(400);
		expect(err.body.pretixKind).toBe('currency');
		expect(expected(w)).toEqual([]);
	});
});

describe('applyManualTicketFigures', () => {
	it('fee x tickets sold and fee x check-outs, source manual', async () => {
		const w = world();
		const id = await createProject(w.ctx, { name: 'Manual', feePerTicketMinor: 10_000_000, ticketsSold: 30, checkOuts: 4 });
		expect(await applyManualTicketFigures(w.ctx, id)).toEqual({ collectedMinor: 300_000_000, refundOwedMinor: 40_000_000 });
		expect(expected(w).map((r) => [r.expected_minor, r.expected_source])).toEqual([[300_000_000, 'manual'], [40_000_000, 'manual']]);
	});
});
