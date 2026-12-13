// Ticket figures for a project: Pretix sync or manual entry -> expected amounts on two purposes
// (docs/projects.md, ADRs 0013-0014). Expected amounts never count as money.
import { error } from '@sveltejs/kit';
import { qOne, nowMs } from '../db';
import { committed } from '../audit';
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

/** Marker rows in purpose_audit (action 'ticket_purpose', details {"role"}) identify the two purposes,
 * so renaming one does not lose it. */
const MARKER = 'ticket_purpose';
const names = (project: string): Record<TicketRole, { name: string; kind: 'income' | 'expense' }> => ({
	collected: { name: `Commitment fee · ${project}`, kind: 'income' },
	refund: { name: `Refund commitment fee · ${project}`, kind: 'expense' }
});

async function findPurpose(db: D1Database, orgId: number, projectId: number, role: TicketRole, fallbackName: string, kind: string): Promise<number | null> {
	const marked = await qOne<{ id: number }>(
		db,
		`SELECT p.id FROM purpose_audit a JOIN purposes p ON p.id = a.purpose_id
		 WHERE a.org_id = ?1 AND a.action = ?2 AND json_extract(a.details,'$.role') = ?3 AND p.project_id = ?4 AND p.org_id = ?1
		 ORDER BY a.id DESC LIMIT 1`,
		[orgId, MARKER, role, projectId]
	);
	if (marked) return marked.id;
	const byName = await qOne<{ id: number }>(db, 'SELECT id FROM purposes WHERE org_id = ?1 AND project_id = ?2 AND kind = ?3 AND lower(name) = lower(?4)', [orgId, projectId, kind, fallbackName]);
	return byName?.id ?? null;
}

async function mark(db: D1Database, orgId: number, purposeId: number, role: TicketRole, membershipId: number): Promise<void> {
	await db
		.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
		.bind(orgId, purposeId, membershipId, MARKER, JSON.stringify({ role }), nowMs())
		.run();
}

/** Finds (via marker, else exact generated name inside the project) or creates the two ticket purposes. */
export async function ensureTicketPurposes(db: D1Database, orgId: number, projectId: number, projectName: string, actorMembershipId: number): Promise<TicketPurposeIds> {
	const spec = names(projectName);
	const out = {} as Record<TicketRole, number>;
	for (const role of ['collected', 'refund'] as const) {
		const { name, kind } = spec[role];
		let id = await findPurpose(db, orgId, projectId, role, name, kind);
		if (id === null) {
			id = await createPurposeRow(db, orgId, name, kind, actorMembershipId);
			if (id === null) throw error(400, `A ${kind} purpose named “${name}” already exists outside this project. Rename or move it, then sync again.`);
			await db.prepare('UPDATE purposes SET project_id = ?1 WHERE id = ?2 AND org_id = ?3').bind(projectId, id, orgId).run();
			await db
				.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,?5,?6,?7)')
				.bind(orgId, id, actorMembershipId, 'created', 'pending', '{}', nowMs())
				.run();
		}
		const marked = await qOne(db, 'SELECT 1 AS ok FROM purpose_audit WHERE purpose_id = ?1 AND action = ?2 AND json_extract(details,\'$.role\') = ?3', [id, MARKER, role]);
		if (!marked) await mark(db, orgId, id, role, actorMembershipId);
		out[role] = id;
	}
	return { collectedPurposeId: out.collected, refundPurposeId: out.refund };
}

/** Ensures the purposes, overwrites both expected amounts, stamps the project and audits it. */
export async function applyTicketFigures(db: D1Database, orgId: number, projectId: number, figures: TicketFigures, source: ExpectedSource, atMs: number, actor: TicketActor): Promise<TicketPurposeIds> {
	const project = await qOne<{ name: string }>(db, 'SELECT name FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, orgId]);
	if (!project) throw error(404, 'Project not found.');
	const ids = await ensureTicketPurposes(db, orgId, projectId, project.name, actor.membershipId);
	await setPurposeExpected(db, orgId, ids.collectedPurposeId, figures.collectedMinor, source, atMs);
	await setPurposeExpected(db, orgId, ids.refundPurposeId, figures.refundOwedMinor, source, atMs);
	if (source === 'pretix') await markProjectSynced(db, orgId, projectId, atMs);
	await committed(db, orgId, actor.userId, source === 'pretix' ? 'project.ticket_synced' : 'project.ticket_figures_set', `project:${projectId}`).run();
	return ids;
}

interface LinkRow { name: string; pretix_event_slug: string | null; pretix_checkin_list_id: number | null; fee_per_ticket_minor: number | null; tickets_sold: number | null; check_outs: number | null }
async function loadProject(ctx: TxnCtx, projectId: number): Promise<LinkRow> {
	const row = await qOne<LinkRow>(ctx.db, 'SELECT name,pretix_event_slug,pretix_checkin_list_id,fee_per_ticket_minor,tickets_sold,check_outs FROM projects WHERE id = ?1 AND org_id = ?2', [projectId, ctx.org.id]);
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
		positions = await client.paidPositions(project.pretix_event_slug);
		exits = await client.exitPositionIds(project.pretix_event_slug, project.pretix_checkin_list_id);
	} catch (cause) {
		if (cause instanceof PretixError) throw error(cause.kind === 'network' || cause.kind === 'rate_limited' ? 502 : 400, cause.message);
		throw cause;
	}
	const price = new Map(positions.map((p) => [p.id, p.priceMinor]));
	const refundIds = exits.filter((id) => price.has(id));
	const collectedMinor = positions.reduce((sum, p) => sum + p.priceMinor, 0);
	const refundOwedMinor = refundIds.reduce((sum, id) => sum + price.get(id)!, 0);
	const at = nowMs();
	await applyTicketFigures(ctx.db, ctx.org.id, projectId, { collectedMinor, refundOwedMinor }, 'pretix', at, { membershipId: me(ctx).id, userId: ctx.user.id });
	return { collectedMinor, refundOwedMinor, paidTicketCount: positions.length, checkOutCount: refundIds.length, syncedAt: isoAt(at) };
}

export async function applyManualTicketFigures(ctx: TxnCtx, projectId: number): Promise<TicketFigures> {
	requirePermission(ctx, 'ManageProjects');
	const p = await loadProject(ctx, projectId);
	if (p.fee_per_ticket_minor === null || p.tickets_sold === null) throw error(400, 'Enter the fee per ticket and tickets sold first.');
	const figures = { collectedMinor: p.fee_per_ticket_minor * p.tickets_sold, refundOwedMinor: p.fee_per_ticket_minor * (p.check_outs ?? 0) };
	await applyTicketFigures(ctx.db, ctx.org.id, projectId, figures, 'manual', nowMs(), { membershipId: me(ctx).id, userId: ctx.user.id });
	return figures;
}
