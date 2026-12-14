// Ticket figures for a project: Pretix sync or manual entry -> expected amounts on two purposes
// (docs/projects.md, ADRs 0013-0014). Expected amounts never count as money.
import { error } from '@sveltejs/kit';
import { qOne, nowMs } from '../db';
import { committedBy } from '../audit';
import type { TxnCtx } from '../txns';
import type { D1Database } from '#lib/d1.ts';
import { isoAt } from '#lib/fmt.ts';
import { me, requirePermission } from '../purposes/shared';
import { createPurposeRow } from '../purposes/mutation';
import { markProjectSynced, setPurposeExpected, type ExpectedSource } from './service';
import { readTicketingToken } from './ticketing';
import { PretixError, pretixClient } from './pretix';

export type TicketRole = 'collected' | 'refund';
export interface TicketFigures { collectedMinor: number; refundOwedMinor: number }
export interface TicketPurposeIds { collectedPurposeId: number; refundPurposeId: number }
export interface TicketActor { membershipId: number; userId: string }
export interface PretixSyncEnv { fetch?: typeof fetch }
export interface PretixSyncResult extends TicketFigures { paidTicketCount: number; checkOutCount: number; syncedAt: string }

const MARKER = 'ticket_purpose';
const names = (project: string): Record<TicketRole, { name: string; kind: 'income' | 'expense' }> => ({
	collected: { name: `Commitment fee · ${project}`, kind: 'income' },
	refund: { name: `Refund commitment fee · ${project}`, kind: 'expense' }
});

/** `purposes.ticket_role` identifies the two generated purposes, so renaming one does not lose it.
 * Falls back to the exact generated name inside the project (purposes created before the column). */
async function findPurpose(db: D1Database, orgId: number, projectId: number, role: TicketRole, fallbackName: string, kind: string): Promise<number | null> {
	const byRole = await qOne<{ id: number }>(db, 'SELECT id FROM purposes WHERE org_id = ?1 AND project_id = ?2 AND ticket_role = ?3', [orgId, projectId, role]);
	if (byRole) return byRole.id;
	const byName = await qOne<{ id: number }>(db, 'SELECT id FROM purposes WHERE org_id = ?1 AND project_id = ?2 AND kind = ?3 AND ticket_role IS NULL AND lower(name) = lower(?4)', [orgId, projectId, kind, fallbackName]);
	return byName?.id ?? null;
}

/** Finds (by ticket_role, else exact generated name inside the project), re-attaches an unattached match, or creates the two ticket purposes. */
export async function ensureTicketPurposes(db: D1Database, orgId: number, projectId: number, projectName: string, actorMembershipId: number): Promise<TicketPurposeIds> {
	const spec = names(projectName);
	const out = {} as Record<TicketRole, number>;
	for (const role of ['collected', 'refund'] as const) {
		const { name, kind } = spec[role];
		let id = await findPurpose(db, orgId, projectId, role, name, kind);
		if (id === null) {
			const unattached = await qOne<{ id: number }>(
				db,
				'SELECT id FROM purposes WHERE org_id = ?1 AND project_id IS NULL AND kind = ?2 AND lower(name) = lower(?3)',
				[orgId, kind, name]
			);
			if (unattached) {
				const now = nowMs();
				const claimed = await db
					.prepare('UPDATE purposes SET project_id = ?1 WHERE id = ?2 AND org_id = ?3 AND project_id IS NULL')
					.bind(projectId, unattached.id, orgId)
					.run();
				if ((claimed.meta?.changes ?? 0) > 0) {
					id = unattached.id;
					await db
						.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
						.bind(orgId, id, actorMembershipId, 'project_changed', JSON.stringify({ fromProjectId: null, toProjectId: projectId }), now)
						.run();
				}
			}
		}
		if (id === null) {
			id = await createPurposeRow(db, orgId, name, kind, actorMembershipId);
			if (id === null) throw error(400, `A ${kind} purpose named “${name}” already exists outside this project. Rename or move it, then sync again.`);
			const now = nowMs();
			await db.batch([
				db.prepare('UPDATE purposes SET project_id = ?1 WHERE id = ?2 AND org_id = ?3').bind(projectId, id, orgId),
				db.prepare('INSERT OR IGNORE INTO purpose_responsibles (purpose_id,membership_id,since) VALUES (?1,?2,?3)').bind(id, actorMembershipId, now),
				db.prepare('INSERT OR IGNORE INTO purpose_responsible_history (purpose_id,membership_id,since) VALUES (?1,?2,?3)').bind(id, actorMembershipId, now),
				db
					.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,?5,?6,?7)')
					.bind(orgId, id, actorMembershipId, 'created', 'pending', '{}', now)
			]);
		}
		const set = await db.prepare('UPDATE purposes SET ticket_role = ?1 WHERE id = ?2 AND org_id = ?3 AND ticket_role IS NULL').bind(role, id, orgId).run();
		if ((set.meta?.changes ?? 0) > 0) {
			// Plain history only; lookups use the column.
			await db
				.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
				.bind(orgId, id, actorMembershipId, MARKER, JSON.stringify({ role }), nowMs())
				.run();
		}
		out[role] = id;
	}
	return { collectedPurposeId: out.collected, refundPurposeId: out.refund };
}

/** Ensures the purposes, overwrites both expected amounts, stamps the project and audits it. */
export async function applyTicketFigures(db: D1Database, orgId: number, projectId: number, figures: TicketFigures, source: ExpectedSource, atMs: number, actor: TicketActor, delegation?: { clientId: string }): Promise<TicketPurposeIds> {
	const project = await qOne<{ name: string }>(db, 'SELECT name FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, orgId]);
	if (!project) throw error(404, 'Project not found.');
	const ids = await ensureTicketPurposes(db, orgId, projectId, project.name, actor.membershipId);
	await setPurposeExpected(db, orgId, ids.collectedPurposeId, figures.collectedMinor, source, atMs);
	await setPurposeExpected(db, orgId, ids.refundPurposeId, figures.refundOwedMinor, source, atMs);
	if (source === 'pretix') await markProjectSynced(db, orgId, projectId, atMs);
	await committedBy({ db, org: { id: orgId }, user: { id: actor.userId }, delegation }, source === 'pretix' ? 'project.ticket_synced' : 'project.ticket_figures_set', `project:${projectId}`).run();
	return ids;
}

interface LinkRow { name: string; pretix_event_slug: string | null; pretix_checkin_list_id: number | null; pretix_checkin_type: string | null; fee_per_ticket_minor: number | null; tickets_sold: number | null; check_outs: number | null }
async function loadProject(ctx: TxnCtx, projectId: number): Promise<LinkRow> {
	const row = await qOne<LinkRow>(ctx.db, 'SELECT name,pretix_event_slug,pretix_checkin_list_id,pretix_checkin_type,fee_per_ticket_minor,tickets_sold,check_outs FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, ctx.org.id]);
	if (!row) throw error(404, 'Project not found.');
	return row;
}

export async function syncProjectFromPretix(ctx: TxnCtx, env: PretixSyncEnv, projectId: number): Promise<PretixSyncResult> {
	requirePermission(ctx, 'ManageProjects');
	const project = await loadProject(ctx, projectId);
	if (!project.pretix_event_slug || project.pretix_checkin_list_id === null) throw error(400, 'Set the Pretix event slug and check-in list on this project first.');
	const conn = await readTicketingToken(ctx);
	if (!conn) throw error(400, 'Connect Pretix in the organization settings first.');
	const client = pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl: env.fetch });
	let positions, exits;
	try {
		const currency = await client.eventCurrency(project.pretix_event_slug);
		if (currency.toUpperCase() !== 'IDR') throw new PretixError('currency', `The Pretix event uses ${currency}, but amounts are stored in IDR. Sync is only supported for IDR events.`);
		positions = await client.paidPositions(project.pretix_event_slug);
		const scanType = project.pretix_checkin_type === 'entry' ? 'entry' : 'exit';
		exits = await client.exitPositionIds(project.pretix_event_slug, project.pretix_checkin_list_id, scanType);
	} catch (cause) {
		if (cause instanceof PretixError) throw error(cause.kind === 'network' || cause.kind === 'rate_limited' ? 502 : 400, { message: cause.message, pretixKind: cause.kind });
		throw cause;
	}
	const price = new Map(positions.map((p) => [p.id, p.priceMinor]));
	const refundIds = exits.filter((id) => price.has(id));
	const collectedMinor = Math.max(0, positions.reduce((sum, p) => sum + p.priceMinor, 0));
	const refundOwedMinor = Math.max(0, refundIds.reduce((sum, id) => sum + price.get(id)!, 0));
	const at = nowMs();
	await applyTicketFigures(ctx.db, ctx.org.id, projectId, { collectedMinor, refundOwedMinor }, 'pretix', at, { membershipId: me(ctx).id, userId: ctx.user.id }, ctx.delegation);
	// Keep the counts so the project page can show them; a Pretix-linked project has no manual figures.
	await ctx.db.prepare('UPDATE projects SET tickets_sold = ?1, check_outs = ?2 WHERE id = ?3 AND org_id = ?4').bind(positions.length, refundIds.length, projectId, ctx.org.id).run();
	return { collectedMinor, refundOwedMinor, paidTicketCount: positions.length, checkOutCount: refundIds.length, syncedAt: isoAt(at) };
}

export async function applyManualTicketFigures(ctx: TxnCtx, projectId: number): Promise<TicketFigures> {
	requirePermission(ctx, 'ManageProjects');
	const p = await loadProject(ctx, projectId);
	if (p.fee_per_ticket_minor === null || p.tickets_sold === null) throw error(400, 'Enter the fee per ticket and tickets sold first.');
	const figures = { collectedMinor: p.fee_per_ticket_minor * p.tickets_sold, refundOwedMinor: p.fee_per_ticket_minor * (p.check_outs ?? 0) };
	await applyTicketFigures(ctx.db, ctx.org.id, projectId, figures, 'manual', nowMs(), { membershipId: me(ctx).id, userId: ctx.user.id }, ctx.delegation);
	return figures;
}

/** Check-in lists for the project page picker. Short timeout and never throws: a Pretix problem only disables the picker. */
export async function listCheckinLists(ctx: TxnCtx, event: string, fetchImpl?: typeof fetch): Promise<{ id: number; name: string }[] | null> {
	try {
		const conn = await readTicketingToken(ctx);
		if (!conn) return [];
		return await pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token, fetchImpl, timeoutMs: 3_000, deadlineMs: 5_000, maxPages: 5 }).checkinLists(event);
	} catch {
		return null;
	}
}
