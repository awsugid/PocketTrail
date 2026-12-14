// Projects (ADR 0013-0015): group purposes; totals sum each purpose's recorded allocations
// when present and fall back to its expected amount when unallocated, while keeping bank-recorded
// totals alongside them. Reads need ViewTransactions, writes ManageProjects. Every change is an
// audit_events row committed in the same batch as the change.
import { error } from '@sveltejs/kit';
import { qAll, qOne, nowMs } from '../db';
import { committedBy } from '../audit';
import type { TxnCtx } from '../txns';
import type { D1Database } from '#lib/d1.ts';
import { isoAt, validDate } from '#lib/fmt.ts';
import { createPurposeRow } from '../purposes/mutation';
import { byteLen, me, requirePermission } from '../purposes/shared';
import type { PretixScanType } from './pretix';

export type ExpectedSource = 'pretix' | 'manual';

export interface ProjectInput {
	name: string;
	startDate?: string | null;
	endDate?: string | null;
	notes?: string;
	pretixEventSlug?: string | null;
	pretixCheckinListId?: number | null;
	pretixCheckinType?: PretixScanType;
	feePerTicketMinor?: number | null;
	ticketsSold?: number | null;
	checkOuts?: number | null;
}

export interface ProjectTotals {
	moneyInMinor: number;
	moneyOutMinor: number;
	netMinor: number;
}

export interface ProjectListItem extends ProjectTotals {
	id: number;
	name: string;
	startDate: string | null;
	endDate: string | null;
	purposeCount: number;
	pretixEventSlug: string | null;
	pretixCheckinListId: number | null;
	syncedAt: string | null;
	ticketsSold: number | null;
	expectedCollectedMinor: number | null;
	expectedRefundMinor: number | null;
}

export interface ProjectPurposeLine {
	purposeId: number;
	name: string;
	kind: 'income' | 'expense';
	recordedMinor: number;
	expectedMinor: number | null;
	/** recordedMinor minus expectedMinor; null while no expected amount is set. */
	differenceMinor: number | null;
	expectedSource: ExpectedSource | null;
	expectedAt: string | null;
	/** Set on the two generated ticket purposes. */
	ticketRole: 'collected' | 'refund' | null;
}

export interface ProjectDetail extends ProjectTotals {
	id: number;
	name: string;
	startDate: string | null;
	endDate: string | null;
	notes: string;
	pretixEventSlug: string | null;
	pretixCheckinListId: number | null;
	pretixCheckinType: PretixScanType;
	feePerTicketMinor: number | null;
	ticketsSold: number | null;
	checkOuts: number | null;
	syncedAt: string | null;
	createdAt: string;
	updatedAt: string;
	recordedMoneyInMinor: number;
	recordedMoneyOutMinor: number;
	recordedNetMinor: number;
	purposes: ProjectPurposeLine[];
	can: { manage: boolean };
}

interface ProjectRow {
	id: number; org_id: number; name: string; start_date: string | null; end_date: string | null; notes: string;
	pretix_event_slug: string | null; pretix_checkin_list_id: number | null; pretix_checkin_type: string | null; fee_per_ticket_minor: number | null;
	tickets_sold: number | null; check_outs: number | null; synced_at: number | null; created_at: number; updated_at: number;
}

const totalsOf = (inMinor: number, outMinor: number): ProjectTotals => ({ moneyInMinor: inMinor, moneyOutMinor: outMinor, netMinor: inMinor - outMinor });

function requireView(ctx: TxnCtx): void {
	requirePermission(ctx, 'ViewTransactions');
}

export async function listProjects(ctx: TxnCtx): Promise<ProjectListItem[]> {
	requireView(ctx);
	const rows = await qAll<{
		id: number; name: string; start_date: string | null; end_date: string | null;
		pretix_event_slug: string | null; pretix_checkin_list_id: number | null; synced_at: number | null; tickets_sold: number | null;
		purpose_count: number; in_minor: number; out_minor: number;
		expected_collected_minor: number | null; expected_refund_minor: number | null;
	}>(
		ctx.db,
		`SELECT pr.id, pr.name, pr.start_date, pr.end_date,
		        pr.pretix_event_slug, pr.pretix_checkin_list_id, pr.synced_at, pr.tickets_sold,
		        (SELECT count(*) FROM purposes p WHERE p.project_id = pr.id AND p.org_id = pr.org_id) AS purpose_count,
		        COALESCE((SELECT sum(CASE WHEN COALESCE((SELECT sum(a.amount_minor) FROM allocations a WHERE a.purpose_id = p.id), 0) > 0 THEN (SELECT sum(a.amount_minor) FROM allocations a WHERE a.purpose_id = p.id) ELSE COALESCE(p.expected_minor, 0) END) FROM purposes p WHERE p.project_id = pr.id AND p.org_id = pr.org_id AND p.kind = 'income'), 0) AS in_minor,
		        COALESCE((SELECT sum(CASE WHEN COALESCE((SELECT sum(a.amount_minor) FROM allocations a WHERE a.purpose_id = p.id), 0) > 0 THEN (SELECT sum(a.amount_minor) FROM allocations a WHERE a.purpose_id = p.id) ELSE COALESCE(p.expected_minor, 0) END) FROM purposes p WHERE p.project_id = pr.id AND p.org_id = pr.org_id AND p.kind = 'expense'), 0) AS out_minor,
		        (SELECT p.expected_minor FROM purposes p WHERE p.project_id = pr.id AND p.org_id = pr.org_id AND p.ticket_role = 'collected' LIMIT 1) AS expected_collected_minor,
		        (SELECT p.expected_minor FROM purposes p WHERE p.project_id = pr.id AND p.org_id = pr.org_id AND p.ticket_role = 'refund' LIMIT 1) AS expected_refund_minor
		 FROM projects pr WHERE pr.org_id = ?1 ORDER BY pr.start_date IS NULL, pr.start_date DESC, pr.id DESC`,
		[ctx.org.id]
	);
	return rows.map((r) => ({
		id: r.id, name: r.name, startDate: r.start_date, endDate: r.end_date, purposeCount: r.purpose_count,
		pretixEventSlug: r.pretix_event_slug, pretixCheckinListId: r.pretix_checkin_list_id,
		syncedAt: r.synced_at === null ? null : isoAt(r.synced_at), ticketsSold: r.tickets_sold,
		expectedCollectedMinor: r.expected_collected_minor, expectedRefundMinor: r.expected_refund_minor,
		...totalsOf(r.in_minor, r.out_minor)
	}));
}

async function projectRow(db: D1Database, orgId: number, id: number): Promise<ProjectRow | null> {
	return qOne<ProjectRow>(db, 'SELECT * FROM projects WHERE id = ?1 AND org_id = ?2', [id, orgId]);
}

/** Per-purpose recorded amounts (allocations) beside the expected amounts, and the project totals. */
export async function projectDetail(ctx: TxnCtx, id: number): Promise<ProjectDetail> {
	requireView(ctx);
	const p = await projectRow(ctx.db, ctx.org.id, id);
	if (!p) throw error(404, 'Project not found.');
	const lines = await qAll<{ id: number; name: string; kind: 'income' | 'expense'; expected_minor: number | null; expected_source: ExpectedSource | null; expected_at: number | null; ticket_role: 'collected' | 'refund' | null; recorded: number }>(
		ctx.db,
		`SELECT p.id, p.name, p.kind, p.expected_minor, p.expected_source, p.expected_at, p.ticket_role, COALESCE(SUM(a.amount_minor), 0) AS recorded
		 FROM purposes p LEFT JOIN allocations a ON a.purpose_id = p.id
		 WHERE p.project_id = ?1 AND p.org_id = ?2 GROUP BY p.id ORDER BY p.kind DESC, p.name COLLATE NOCASE, p.id`,
		[id, ctx.org.id]
	);
	const purposes: ProjectPurposeLine[] = lines.map((l) => ({
		purposeId: l.id,
		name: l.name,
		kind: l.kind,
		recordedMinor: l.recorded,
		expectedMinor: l.expected_minor,
		differenceMinor: l.expected_minor === null ? null : l.recorded - l.expected_minor,
		expectedSource: l.expected_source,
		expectedAt: l.expected_at === null ? null : isoAt(l.expected_at),
		ticketRole: l.ticket_role
	}));
	const effective = (l: ProjectPurposeLine) => (l.recordedMinor > 0 ? l.recordedMinor : (l.expectedMinor ?? 0));
	const sumEffective = (kind: string) => purposes.filter((l) => l.kind === kind).reduce((s, l) => s + effective(l), 0);
	const sumRecorded = (kind: string) => purposes.filter((l) => l.kind === kind).reduce((s, l) => s + l.recordedMinor, 0);
	const recordedIn = sumRecorded('income');
	const recordedOut = sumRecorded('expense');
	return {
		id: p.id, name: p.name, startDate: p.start_date, endDate: p.end_date, notes: p.notes,
		pretixEventSlug: p.pretix_event_slug, pretixCheckinListId: p.pretix_checkin_list_id,
		pretixCheckinType: p.pretix_checkin_type === 'entry' ? 'entry' : 'exit',
		feePerTicketMinor: p.fee_per_ticket_minor, ticketsSold: p.tickets_sold, checkOuts: p.check_outs,
		syncedAt: p.synced_at === null ? null : isoAt(p.synced_at),
		createdAt: isoAt(p.created_at), updatedAt: isoAt(p.updated_at),
		recordedMoneyInMinor: recordedIn,
		recordedMoneyOutMinor: recordedOut,
		recordedNetMinor: recordedIn - recordedOut,
		purposes,
		...totalsOf(sumEffective('income'), sumEffective('expense')),
		can: { manage: ctx.can('ManageProjects') }
	};
}

// ------------------------------------------------------------------ writes

const optText = (value: string | null | undefined, max: number, label: string): string | null => {
	const text = (value ?? '').trim();
	if (text === '') return null;
	if (text.length > max) throw error(400, `${label} is limited to ${max} characters.`);
	return text;
};
const optCount = (value: number | null | undefined, label: string): number | null => {
	if (value === null || value === undefined) return null;
	if (!Number.isSafeInteger(value) || value < 0) throw error(400, `${label} must be a whole number of zero or more.`);
	return value;
};
const optDate = (value: string | null | undefined, label: string): string | null => {
	const text = (value ?? '').trim();
	if (text === '') return null;
	if (!validDate(text)) throw error(400, `${label} must be a valid date (YYYY-MM-DD).`);
	return text;
};

function clean(input: ProjectInput) {
	const name = (input.name ?? '').trim();
	if (name === '' || name.length > 300) throw error(400, 'Supply a project name of up to 300 characters.');
	const startDate = optDate(input.startDate, 'Start date');
	const endDate = optDate(input.endDate, 'End date');
	if (startDate && endDate && endDate < startDate) throw error(400, 'The end date cannot be before the start date.');
	return {
		name, startDate, endDate,
		notes: (input.notes ?? '').trim().slice(0, 16000),
		pretixEventSlug: optText(input.pretixEventSlug, 200, 'Pretix event slug'),
		pretixCheckinListId: optCount(input.pretixCheckinListId, 'Check-in list id'),
		pretixCheckinType: (input.pretixCheckinType === 'entry' ? 'entry' : 'exit') as PretixScanType,
		feePerTicketMinor: optCount(input.feePerTicketMinor, 'Fee per ticket'),
		ticketsSold: optCount(input.ticketsSold, 'Tickets sold'),
		checkOuts: optCount(input.checkOuts, 'Check-outs')
	};
}

async function ensureNameFree(ctx: TxnCtx, name: string, exceptId: number | null): Promise<void> {
	const clash = await qOne(ctx.db, 'SELECT 1 AS ok FROM projects WHERE org_id = ?1 AND lower(name) = lower(?2) AND id <> ?3', [ctx.org.id, name, exceptId ?? -1]);
	if (clash) throw error(400, 'A project with this name already exists.');
}

export async function createProject(ctx: TxnCtx, input: ProjectInput): Promise<number> {
	requirePermission(ctx, 'ManageProjects');
	const c = clean(input);
	await ensureNameFree(ctx, c.name, null);
	const now = nowMs();
	await ctx.db.batch([
		ctx.db
			.prepare(
				`INSERT INTO projects (org_id,name,start_date,end_date,notes,pretix_event_slug,pretix_checkin_list_id,pretix_checkin_type,fee_per_ticket_minor,tickets_sold,check_outs,created_by_membership_id,created_at,updated_at)
				 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13) `
			)
			.bind(ctx.org.id, c.name, c.startDate, c.endDate, c.notes, c.pretixEventSlug, c.pretixCheckinListId, c.pretixCheckinType, c.feePerTicketMinor, c.ticketsSold, c.checkOuts, me(ctx).id, now),
		committedBy(ctx, 'project.created', `project:${c.name}`)
	]);
	const created = await qOne<{ id: number }>(ctx.db, 'SELECT id FROM projects WHERE org_id = ?1 AND lower(name) = lower(?2)', [ctx.org.id, c.name]);
	if (!created) throw error(500, 'Project was not created.');
	return created.id;
}

export async function updateProject(ctx: TxnCtx, id: number, input: ProjectInput): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	if (!(await projectRow(ctx.db, ctx.org.id, id))) throw error(404, 'Project not found.');
	const c = clean(input);
	await ensureNameFree(ctx, c.name, id);
	await ctx.db.batch([
		ctx.db
			.prepare(
				`UPDATE projects SET name=?1,start_date=?2,end_date=?3,notes=?4,pretix_event_slug=?5,pretix_checkin_list_id=?6,pretix_checkin_type=?7,fee_per_ticket_minor=?8,tickets_sold=?9,check_outs=?10,updated_at=?11
				 WHERE id=?12 AND org_id=?13`
			)
			.bind(c.name, c.startDate, c.endDate, c.notes, c.pretixEventSlug, c.pretixCheckinListId, c.pretixCheckinType, c.feePerTicketMinor, c.ticketsSold, c.checkOuts, nowMs(), id, ctx.org.id),
		committedBy(ctx, 'project.updated', `project:${id}`)
	]);
}

/** Deleting a project detaches its purposes; they and their allocations are untouched. */
export async function deleteProject(ctx: TxnCtx, id: number): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	if (!(await projectRow(ctx.db, ctx.org.id, id))) throw error(404, 'Project not found.');
	await ctx.db.batch([
		ctx.db.prepare('UPDATE purposes SET project_id = NULL, ticket_role = NULL WHERE project_id = ?1 AND org_id = ?2').bind(id, ctx.org.id),
		ctx.db.prepare('DELETE FROM projects WHERE id = ?1 AND org_id = ?2').bind(id, ctx.org.id),
		committedBy(ctx, 'project.deleted', `project:${id}`)
	]);
}

/** Creates a new purpose directly inside a project and assigns the acting member as responsible. */
export async function createProjectPurpose(ctx: TxnCtx, projectId: number, input: { name: string; kind: string; expectedMinor?: number | null }): Promise<number> {
	requirePermission(ctx, 'ManagePurposes');
	requirePermission(ctx, 'ManageProjects');
	if (!(await projectRow(ctx.db, ctx.org.id, projectId))) throw error(404, 'Project not found.');
	const name = (input.name ?? '').trim();
	if (name === '' || byteLen(name) > 300) throw error(400, 'Supply a purpose name of up to 300 characters.');
	if (input.kind !== 'income' && input.kind !== 'expense') throw error(400, 'Choose whether the purpose records income or expense.');
	const expectedMinor = input.expectedMinor ?? null;
	if (expectedMinor === null || !Number.isSafeInteger(expectedMinor) || expectedMinor <= 0) {
		throw error(400, 'Expected amount must be a positive IDR figure.');
	}
	const mine = me(ctx);
	const createdId = await createPurposeRow(ctx.db, ctx.org.id, name, input.kind, mine.id);
	if (createdId === null) throw error(400, `A ${input.kind} purpose with this name already exists.`);
	const now = nowMs();
	await ctx.db.batch([
		ctx.db
			.prepare('UPDATE purposes SET project_id = ?1, expected_minor = ?2, expected_source = ?3, expected_at = ?4 WHERE id = ?5 AND org_id = ?6')
			.bind(projectId, expectedMinor, 'manual', now, createdId, ctx.org.id),
		ctx.db.prepare('INSERT OR IGNORE INTO purpose_responsibles (purpose_id,membership_id,since) VALUES (?1,?2,?3)').bind(createdId, mine.id, now),
		ctx.db.prepare('INSERT OR IGNORE INTO purpose_responsible_history (purpose_id,membership_id,since) VALUES (?1,?2,?3)').bind(createdId, mine.id, now),
		ctx.db
			.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,?5,?6,?7)')
			.bind(ctx.org.id, createdId, mine.id, 'created', 'pending', JSON.stringify({ projectId, expectedMinor }), now),
		committedBy(ctx, 'project.purpose_moved', `purpose:${createdId}`)
	]);
	return createdId;
}

/** Updates the manual expected amount on a purpose belonging to a project. */
export async function updateProjectPurposeExpected(ctx: TxnCtx, projectId: number, purposeId: number, expectedMinor: number | null): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	if (expectedMinor === null || !Number.isSafeInteger(expectedMinor) || expectedMinor <= 0) {
		throw error(400, 'Expected amount must be a positive IDR figure.');
	}
	const purpose = await qOne<{ id: number; expected_minor: number | null }>(
		ctx.db,
		'SELECT id, expected_minor FROM purposes WHERE id = ?1 AND org_id = ?2 AND project_id = ?3',
		[purposeId, ctx.org.id, projectId]
	);
	if (!purpose) throw error(404, 'Purpose not found in this project.');
	if (purpose.expected_minor === expectedMinor) return;
	const now = nowMs();
	const mine = me(ctx);
	await ctx.db.batch([
		ctx.db
			.prepare('UPDATE purposes SET expected_minor = ?1, expected_source = ?2, expected_at = ?3, updated_at = ?4 WHERE id = ?5 AND org_id = ?6')
			.bind(expectedMinor, 'manual', now, now, purposeId, ctx.org.id),
		ctx.db
			.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
			.bind(ctx.org.id, purposeId, mine.id, 'expected_updated', JSON.stringify({ before: purpose.expected_minor, after: expectedMinor }), now),
		committedBy(ctx, 'purpose.expected_updated', `purpose:${purposeId}`)
	]);
}

/** Moves a purpose into a project, or out with `projectId = null`. Both must belong to this organization. */
export async function setPurposeProject(ctx: TxnCtx, purposeId: number, projectId: number | null): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	const purpose = await qOne<{ id: number; project_id: number | null }>(ctx.db, 'SELECT id, project_id FROM purposes WHERE id = ?1 AND org_id = ?2', [purposeId, ctx.org.id]);
	if (!purpose) throw error(404, 'Purpose not found.');
	if (projectId !== null && !(await projectRow(ctx.db, ctx.org.id, projectId))) throw error(400, 'Choose a project of this organization.');
	if (purpose.project_id === projectId) return;
	const mine = me(ctx);
	await ctx.db.batch([
		ctx.db.prepare('UPDATE purposes SET project_id = ?1, ticket_role = NULL WHERE id = ?2 AND org_id = ?3').bind(projectId, purposeId, ctx.org.id),
		ctx.db
			.prepare('INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES (?1,?2,?3,?4,NULL,NULL,?5,?6)')
			.bind(ctx.org.id, purposeId, mine.id, 'project_changed', JSON.stringify({ before: purpose.project_id, after: projectId }), nowMs()),
		committedBy(ctx, 'project.purpose_moved', `purpose:${purposeId}`)
	]);
}

/** System write used by the ticketing sync and manual-figure refresh: sets the expected amount beside
 * the recorded one. Callers authorize (ManageProjects). It never touches allocations or totals. */
export async function setPurposeExpected(db: D1Database, orgId: number, purposeId: number, expectedMinor: number | null, source: ExpectedSource | null, atMs: number = nowMs()): Promise<boolean> {
	if (expectedMinor !== null && (!Number.isSafeInteger(expectedMinor) || expectedMinor < 0)) throw error(400, 'Expected amount must be zero or more minor units.');
	const result = await db
		.prepare('UPDATE purposes SET expected_minor = ?1, expected_source = ?2, expected_at = ?3 WHERE id = ?4 AND org_id = ?5')
		.bind(expectedMinor, expectedMinor === null ? null : source, expectedMinor === null ? null : atMs, purposeId, orgId)
		.run();
	return (result.meta?.changes ?? 0) > 0;
}

/** Records the time of the last Pretix sync on the project. */
export async function markProjectSynced(db: D1Database, orgId: number, projectId: number, atMs: number = nowMs()): Promise<void> {
	await db.prepare('UPDATE projects SET synced_at = ?1 WHERE id = ?2 AND org_id = ?3').bind(atMs, projectId, orgId).run();
}
