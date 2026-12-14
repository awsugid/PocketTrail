// Projects: Pretix events listing, annotation with linked projects, one-click project creation and the connection test.
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import type { Permission } from '../src/lib/server/permissions';
import type { TxnCtx } from '../src/lib/server/txns';
import {
	createProject, createProjectFromEvent, jakartaDate, linkProjectToEvent, listPretixEvents, pickI18nName, pretixClient, projectDetail, saveTicketingConnection, testTicketingConnection
} from '../src/lib/server/projects';

const SECRET = 'test-secret-test-secret-test-secret-0123';
const TOKEN = 'pretix-token-AbCdEf0123456789';
const BASE = 'https://tickets.example.test';

function world() {
	const { db } = testDatabase();
	const run = (sql: string, ...p: unknown[]) => void db.prepare(sql).bind(...(p as never[])).run();
	run("INSERT INTO users (id, email, name, created_at) VALUES ('u1','one@example.test','One',0)");
	run("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1,'a','A',1,0)");
	run("INSERT INTO roles (id, org_id, name, permissions) VALUES (10,1,'Admin','[]')");
	run("INSERT INTO memberships (id, org_id, user_id, role_id, handle, created_at) VALUES (1,1,'u1',10,'one',0)");
	const make = (granted: Permission[]) => ({
		user: { id: 'u1' }, db, env: { SECRET_SESSION_KEY: SECRET }, org: { id: 1, slug: 'a', name: 'X' },
		memberRows: [{ id: 1, org_id: 1, user_id: 'u1', role_id: 10, handle: 'one', created_at: 0, removed_at: null, invited: 0, name: 'One', email: 'one@example.test' }],
		roleRows: [], can: (p: Permission) => granted.includes(p)
	}) as unknown as TxnCtx;
	return { db, ctx: make(['ViewTransactions', 'ManagePurposes', 'ManageProjects']), viewer: make(['ViewTransactions']) };
}

const EVENTS = [
	{ slug: 'old', name: { en: 'Old Camp' }, date_from: '2024-03-01T09:00:00+07:00', date_to: '2024-03-02T17:00:00+07:00', currency: 'IDR', live: true },
	{ slug: 'draft', name: { id: 'Kemah Draf', en: 'Draft Camp' }, date_from: '2027-01-10T00:00:00Z', date_to: null, currency: 'IDR', live: false },
	{ slug: 'usd', name: { en: 'Abroad' }, date_from: '2026-05-05T10:00:00Z', date_to: '2026-05-06T10:00:00Z', currency: 'USD', live: true },
	{ slug: 'solo', name: { en: 'Solo Fest' }, date_from: '2026-08-01T17:30:00Z', date_to: '2026-08-02T10:00:00Z', currency: 'IDR', live: true },
	{ slug: 'nodate', name: 'No Date', date_from: null, date_to: null, currency: 'IDR', live: true }
];
const LISTS: Record<string, { id: number; name: string }[]> = { solo: [{ id: 5, name: 'Gate A' }], old: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] };

function fakeFetch(opts: { fail?: number; failSync?: number } = {}, seen: string[] = []): typeof fetch {
	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		seen.push(`${url.pathname}?${url.searchParams}`);
		expect((init?.headers as Record<string, string>).Authorization).toBe(`Token ${TOKEN}`);
		if (opts.fail) return new Response('no', { status: opts.fail });
		if (url.pathname.endsWith('/orderpositions/')) {
			if (opts.failSync) return new Response('no', { status: opts.failSync });
			return new Response(JSON.stringify({ count: 2, next: null, results: [{ id: 10, price: '100000.00' }, { id: 11, price: '100000.00' }] }), { status: 200 });
		}
		if (url.pathname.endsWith('/checkins/')) {
			if (opts.failSync) return new Response('no', { status: opts.failSync });
			return new Response(JSON.stringify({ count: 1, next: null, results: [{ position: 10, auto_checked_in: false }] }), { status: 200 });
		}
		const one = /\/events\/([^/]+)\/(checkinlists\/)?$/.exec(url.pathname);
		if (one) {
			if (one[2]) return new Response(JSON.stringify({ count: 0, next: null, results: LISTS[one[1]!] ?? [] }), { status: 200 });
			const ev = EVENTS.find((e) => e.slug === one[1]);
			return ev ? new Response(JSON.stringify(ev), { status: 200 }) : new Response('{}', { status: 404 });
		}
		// Two per page to exercise `next`.
		const page = Number(url.searchParams.get('p') ?? '1');
		const next = new URL(url);
		next.searchParams.set('p', String(page + 1));
		return new Response(JSON.stringify({ count: EVENTS.length, next: page * 2 < EVENTS.length ? next.toString() : null, results: EVENTS.slice((page - 1) * 2, page * 2) }), { status: 200 });
	}) as typeof fetch;
}

async function connected() {
	const w = world();
	await saveTicketingConnection(w.ctx, { baseUrl: BASE, organizerSlug: 'org', token: TOKEN });
	return w;
}

describe('event helpers', () => {
	it('picks id, then en, then the first name', () => {
		expect(pickI18nName({ id: 'Kemah', en: 'Camp' })).toBe('Kemah');
		expect(pickI18nName({ en: 'Camp', de: 'Lager' })).toBe('Camp');
		expect(pickI18nName({ de: 'Lager' })).toBe('Lager');
		expect(pickI18nName('Plain')).toBe('Plain');
	});
	it('turns instants into Jakarta calendar dates', () => {
		expect(jakartaDate('2026-08-01T17:30:00Z')).toBe('2026-08-02');
		expect(jakartaDate(null)).toBeNull();
	});
});

describe('Pretix events listing', () => {
	it('follows pages with the bounded client and requests newest first', async () => {
		const seen: string[] = [];
		const events = await pretixClient({ baseUrl: BASE, organizerSlug: 'org', token: TOKEN, fetchImpl: fakeFetch({}, seen) }).events();
		expect(events.map((e) => e.slug)).toEqual(['old', 'draft', 'usd', 'solo', 'nodate']);
		expect(seen[0]).toContain('/api/v1/organizers/org/events/');
		expect(seen[0]).toContain('ordering=-date_from');
		expect(events[1]).toMatchObject({ name: 'Kemah Draf', live: false, startDate: '2027-01-10', endDate: null });
		expect(seen).toHaveLength(3);
	});

	it('annotates linked events, sorts newest first with undated last, and needs a connection', async () => {
		const w = await connected();
		await createProject(w.ctx, { name: 'Camp', pretixEventSlug: 'old' });
		const result = await listPretixEvents(w.ctx, fakeFetch());
		expect(result).toMatchObject({ connected: true, organizerSlug: 'org', failure: null });
		expect(result.events.map((e) => e.slug)).toEqual(['draft', 'solo', 'usd', 'old', 'nodate']);
		expect(result.events.find((e) => e.slug === 'old')?.linkedProject).toMatchObject({ name: 'Camp' });
		expect(result.events.find((e) => e.slug === 'solo')?.linkedProject).toBeNull();
		expect(await listPretixEvents(world().ctx, fakeFetch())).toMatchObject({ connected: false, events: [] });
	});

	it('reports a Pretix failure instead of throwing, and refuses viewers', async () => {
		const w = await connected();
		expect(await listPretixEvents(w.ctx, fakeFetch({ fail: 401 }))).toMatchObject({ connected: true, events: [], failure: 'unauthorized' });
		await expect(listPretixEvents(w.viewer, fakeFetch())).rejects.toSatisfy((e) => isHttpError(e) && e.status === 403);
	});
});

describe('one-click project from an event', () => {
	it('uses the name and dates, links the event, picks the only check-in list and auto-syncs', async () => {
		const w = await connected();
		const { projectId: id, synced, syncFailureKind } = await createProjectFromEvent(w.ctx, 'solo', fakeFetch());
		expect(syncFailureKind).toBeNull();
		expect(synced).toMatchObject({ collectedMinor: 20_000_000, refundOwedMinor: 10_000_000, paidTicketCount: 2, checkOutCount: 1 });
		expect(await projectDetail(w.ctx, id)).toMatchObject({ name: 'Solo Fest', startDate: '2026-08-02', endDate: '2026-08-02', pretixEventSlug: 'solo', pretixCheckinListId: 5, ticketsSold: 2, checkOuts: 1 });
	});
	it('still creates the project best-effort when auto-sync fails', async () => {
		const w = await connected();
		const { projectId: id, synced, syncFailureKind } = await createProjectFromEvent(w.ctx, 'solo', fakeFetch({ failSync: 500 }));
		expect(synced).toBeNull();
		expect(syncFailureKind).toBe('bad_response');
		expect(await projectDetail(w.ctx, id)).toMatchObject({ name: 'Solo Fest', pretixEventSlug: 'solo', pretixCheckinListId: 5, syncedAt: null });
	});
	it('leaves the list for the detail page when there are several or none', async () => {
		const w = await connected();
		const { projectId: several, synced: severalSynced } = await createProjectFromEvent(w.ctx, 'old', fakeFetch());
		expect(severalSynced).toBeNull();
		expect(await projectDetail(w.ctx, several)).toMatchObject({ pretixEventSlug: 'old', pretixCheckinListId: null });
		const { projectId: draft } = await createProjectFromEvent(w.ctx, 'draft', fakeFetch());
		expect(await projectDetail(w.ctx, draft)).toMatchObject({ name: 'Kemah Draf', startDate: '2027-01-10', endDate: null, pretixCheckinListId: null });
	});
	it('refuses non-IDR events, linked events and missing events', async () => {
		const w = await connected();
		await expect(createProjectFromEvent(w.ctx, 'usd', fakeFetch())).rejects.toMatchObject({ status: 400, body: { pretixKind: 'currency' } });
		await createProjectFromEvent(w.ctx, 'solo', fakeFetch());
		await expect(createProjectFromEvent(w.ctx, 'solo', fakeFetch())).rejects.toSatisfy((e) => isHttpError(e) && e.status === 400);
		await expect(createProjectFromEvent(w.ctx, 'nope', fakeFetch())).rejects.toMatchObject({ status: 400, body: { pretixKind: 'not_found' } });
	});
	it('avoids a name clash with an existing project', async () => {
		const w = await connected();
		await createProject(w.ctx, { name: 'solo fest' });
		const { projectId: id } = await createProjectFromEvent(w.ctx, 'solo', fakeFetch());
		expect((await projectDetail(w.ctx, id)).name).toBe('Solo Fest (solo)');
	});
});

describe('linking and connection test', () => {
	it('links a project to an event, auto-syncs when a list is picked, and blocks an event used elsewhere', async () => {
		const w = await connected();
		const a = await createProject(w.ctx, { name: 'A', startDate: '2026-01-01', feePerTicketMinor: 100, ticketsSold: 3 });
		const outcome = await linkProjectToEvent(w.ctx, a, 'solo', 5, fakeFetch());
		expect(outcome.syncFailureKind).toBeNull();
		expect(outcome.synced).toMatchObject({ collectedMinor: 20_000_000, refundOwedMinor: 10_000_000, paidTicketCount: 2, checkOutCount: 1 });
		expect(await projectDetail(w.ctx, a)).toMatchObject({ startDate: '2026-01-01', pretixEventSlug: 'solo', pretixCheckinListId: 5, feePerTicketMinor: null, ticketsSold: 2, checkOuts: 1 });
		const b = await createProject(w.ctx, { name: 'B' });
		await expect(linkProjectToEvent(w.ctx, b, 'solo', 5, fakeFetch())).rejects.toSatisfy((e) => isHttpError(e) && e.status === 400);
		await expect(linkProjectToEvent(w.ctx, b, 'usd', null, fakeFetch())).rejects.toMatchObject({ body: { pretixKind: 'currency' } });
		const failOutcome = await linkProjectToEvent(w.ctx, b, 'old', 1, fakeFetch({ failSync: 500 }));
		expect(failOutcome.synced).toBeNull();
		expect(failOutcome.syncFailureKind).toBe('bad_response');
		expect(await projectDetail(w.ctx, b)).toMatchObject({ pretixEventSlug: 'old', pretixCheckinListId: 1, syncedAt: null });
	});
	it('tests the connection with the organizer and event count, or a translated kind', async () => {
		const w = await connected();
		expect(await testTicketingConnection(w.ctx, fakeFetch())).toEqual({ organizerSlug: 'org', eventCount: 5 });
		await expect(testTicketingConnection(w.ctx, fakeFetch({ fail: 403 }))).rejects.toMatchObject({ status: 400, body: { pretixKind: 'forbidden' } });
		await expect(testTicketingConnection(world().ctx, fakeFetch())).rejects.toSatisfy((e) => isHttpError(e) && e.status === 400);
	});
});
