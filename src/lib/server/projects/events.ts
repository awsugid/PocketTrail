// The organizer's Pretix events beside the projects they are linked to: the picker on the project
// page, the "events not yet a project" list, one-click project creation and the connection test.
// Every call is bounded (short timeouts, page cap) so a slow Pretix never blocks a page for long.
import { error, isHttpError } from '@sveltejs/kit';
import { qAll } from '../db';
import type { TxnCtx } from '../txns';
import { requirePermission } from '../purposes/shared';
import { createProject, projectDetail, updateProject } from './service';
import { syncProjectFromPretix, type PretixSyncResult } from './sync';
import { readTicketingToken } from './ticketing';
import { PretixError, pretixClient, type PretixErrorKind, type PretixEvent, type PretixScanType } from './pretix';

export interface EventSyncOutcome {
	synced: PretixSyncResult | null;
	syncFailureKind: string | null;
	syncFailureMessage: string | null;
}

export interface CreateProjectFromEventResult extends EventSyncOutcome {
	projectId: number;
}

export interface PretixEventOption extends PretixEvent {
	/** The project this event is already linked to, if any. */
	linkedProject: { id: number; name: string } | null;
}

export interface PretixEventsResult {
	connected: boolean;
	organizerSlug: string | null;
	events: PretixEventOption[];
	/** Set when Pretix could not be read; `events` is then empty. */
	failure: PretixErrorKind | null;
}

const bounded = { timeoutMs: 4_000, deadlineMs: 10_000, maxPages: 10 } as const;

/** Newest start first; events without a date last. */
function newestFirst(a: PretixEvent, b: PretixEvent): number {
	if (a.startDate !== b.startDate) return a.startDate === null ? 1 : b.startDate === null ? -1 : a.startDate < b.startDate ? 1 : -1;
	return a.name.localeCompare(b.name);
}

export function annotate(events: PretixEvent[], linked: Map<string, { id: number; name: string }>): PretixEventOption[] {
	return events.map((e) => ({ ...e, linkedProject: linked.get(e.slug) ?? null })).sort(newestFirst);
}

/** Projects of this organization that carry a Pretix event slug. */
async function linkedProjects(ctx: TxnCtx): Promise<Map<string, { id: number; name: string }>> {
	const rows = await qAll<{ id: number; name: string; pretix_event_slug: string }>(ctx.db, 'SELECT id, name, pretix_event_slug FROM projects WHERE org_id = ?1 AND pretix_event_slug IS NOT NULL', [ctx.org.id]);
	return new Map(rows.map((r) => [r.pretix_event_slug, { id: r.id, name: r.name }]));
}

/** Events of the connected organizer, each marked with the project it belongs to. Never throws for Pretix problems. */
export async function listPretixEvents(ctx: TxnCtx, fetchImpl?: typeof fetch): Promise<PretixEventsResult> {
	requirePermission(ctx, 'ManageProjects');
	const conn = await readTicketingToken(ctx);
	if (!conn) return { connected: false, organizerSlug: null, events: [], failure: null };
	try {
		const events = await pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl, ...bounded }).events();
		return { connected: true, organizerSlug: conn.organizerSlug, events: annotate(events, await linkedProjects(ctx)), failure: null };
	} catch (cause) {
		return { connected: true, organizerSlug: conn.organizerSlug, events: [], failure: cause instanceof PretixError ? cause.kind : 'network' };
	}
}

function pretixFailure(cause: unknown): never {
	if (cause instanceof PretixError) throw error(cause.kind === 'network' || cause.kind === 'rate_limited' ? 502 : 400, { message: cause.message, pretixKind: cause.kind });
	throw cause;
}

/** "Tes koneksi": reads the events endpoint and reports the organizer and how many events it has. */
export async function testTicketingConnection(ctx: TxnCtx, fetchImpl?: typeof fetch): Promise<{ organizerSlug: string; eventCount: number }> {
	requirePermission(ctx, 'ManageProjects');
	const conn = await readTicketingToken(ctx);
	if (!conn) throw error(400, 'Connect Pretix in the organization settings first.');
	try {
		const events = await pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl, ...bounded }).events();
		return { organizerSlug: conn.organizerSlug, eventCount: events.length };
	} catch (cause) {
		return pretixFailure(cause);
	}
}

async function tryAutoSync(ctx: TxnCtx, projectId: number, fetchImpl?: typeof fetch): Promise<EventSyncOutcome> {
	try {
		const synced = await syncProjectFromPretix(ctx, { fetch: fetchImpl }, projectId);
		return { synced, syncFailureKind: null, syncFailureMessage: null };
	} catch (cause) {
		if (isHttpError(cause)) {
			const body = cause.body as { message?: string; pretixKind?: string };
			return { synced: null, syncFailureKind: body.pretixKind ?? 'unknown', syncFailureMessage: body.message ?? 'Sync failed.' };
		}
		return { synced: null, syncFailureKind: 'network', syncFailureMessage: cause instanceof Error ? cause.message : 'Sync failed.' };
	}
}

/** Creates a project from an unlinked IDR event (its name and dates) and links the event. The check-in
 * list is picked when the event has exactly one (and synced best-effort); otherwise the project page asks for it. */
export async function createProjectFromEvent(ctx: TxnCtx, slug: string, fetchImpl?: typeof fetch): Promise<CreateProjectFromEventResult> {
	requirePermission(ctx, 'ManageProjects');
	const conn = await readTicketingToken(ctx);
	if (!conn) throw error(400, 'Connect Pretix in the organization settings first.');
	const client = pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl, ...bounded });
	let event: PretixEvent;
	let lists: { id: number; name: string }[] = [];
	try {
		event = await client.event(slug);
		if (event.currency.toUpperCase() !== 'IDR') throw new PretixError('currency', `The Pretix event uses ${event.currency}, but amounts are stored in IDR.`);
		// A failing list lookup only leaves the list for the project page.
		lists = await client.checkinLists(slug).catch(() => []);
	} catch (cause) {
		return pretixFailure(cause);
	}
	const linked = (await linkedProjects(ctx)).get(slug);
	if (linked) throw error(400, `This event is already linked to the project “${linked.name}”.`);
	const taken = new Set((await qAll<{ name: string }>(ctx.db, 'SELECT lower(name) AS name FROM projects WHERE org_id = ?1', [ctx.org.id])).map((r) => r.name));
	const name = taken.has(event.name.toLowerCase()) ? `${event.name} (${event.slug})` : event.name;
	const endDate = event.startDate && event.endDate && event.endDate < event.startDate ? null : event.endDate;
	const checkinListId = lists.length === 1 ? lists[0]!.id : null;
	const projectId = await createProject(ctx, { name: name.slice(0, 300), startDate: event.startDate, endDate, pretixEventSlug: event.slug, pretixCheckinListId: checkinListId });
	if (checkinListId === null) return { projectId, synced: null, syncFailureKind: null, syncFailureMessage: null };
	return { projectId, ...(await tryAutoSync(ctx, projectId, fetchImpl)) };
}

/** Links an existing project to an IDR event (and a check-in list of it, syncing best-effort when a list is given). Dates and name stay as they are. */
export async function linkProjectToEvent(
	ctx: TxnCtx,
	projectId: number,
	slug: string,
	checkinListId: number | null,
	fetchImpl?: typeof fetch,
	checkinType: PretixScanType = 'exit'
): Promise<EventSyncOutcome> {
	requirePermission(ctx, 'ManageProjects');
	const conn = await readTicketingToken(ctx);
	if (!conn) throw error(400, 'Connect Pretix in the organization settings first.');
	try {
		const event = await pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl, ...bounded }).event(slug);
		if (event.currency.toUpperCase() !== 'IDR') throw new PretixError('currency', `The Pretix event uses ${event.currency}, but amounts are stored in IDR.`);
	} catch (cause) {
		return pretixFailure(cause);
	}
	const other = (await linkedProjects(ctx)).get(slug);
	if (other && other.id !== projectId) throw error(400, `This event is already linked to the project “${other.name}”.`);
	const current = await projectDetail(ctx, projectId);
	await updateProject(ctx, projectId, {
		name: current.name, startDate: current.startDate, endDate: current.endDate, notes: current.notes,
		pretixEventSlug: slug, pretixCheckinListId: checkinListId, pretixCheckinType: checkinType, feePerTicketMinor: null, ticketsSold: null, checkOuts: null
	});
	if (checkinListId === null) return { synced: null, syncFailureKind: null, syncFailureMessage: null };
	return tryAutoSync(ctx, projectId, fetchImpl);
}
