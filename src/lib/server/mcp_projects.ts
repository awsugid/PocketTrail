// MCP adapter for projects (docs/projects.md, ADR 0013-0015): list_projects, project_details (projects:read) and
// create_project, update_project, set_purpose_project, sync_project_ticketing (projects:write), plus create_purpose
// (purposes:write). Every tool calls the same services the web pages use; nothing is re-implemented here.
// Writes need the organization permission on top of the scope (ManageProjects; create_purpose: ManagePurposes, and
// ManageProjects when it also sets a project). The Pretix token never appears in input or output.
import { error, isRedirect, type RequestEvent } from '@sveltejs/kit';
import { qOne, exec, nowMs } from './db';
import { orgArg, orgRef, recordOrg, selectOrgs } from './mcp_orgs';
import { toolByName } from './mcp_contract';
import type { Credential } from './mcp';
import type { TxnCtx } from './txns';
import { applyManualTicketFigures, createProject, listProjects, projectDetail, setPurposeProject, syncProjectFromPretix, updateProject, type ProjectInput } from './projects';

function only(args: Record<string, unknown>, allowed: string[]) {
	const unknown = Object.keys(args).find((key) => key !== 'org' && !allowed.includes(key));
	if (unknown !== undefined) throw error(400, `Unknown argument ${unknown}. Accepted: ${['org', ...allowed].join(', ')}.`);
}
function id(args: Record<string, unknown>, key: string, what: string): number {
	const value = args[key];
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw error(400, `Valid ${what} ID required.`);
	return value;
}
const nullableText = (value: unknown, key: string): string | null | undefined => {
	if (value === undefined || value === null) return value;
	if (typeof value !== 'string') throw error(400, `${key} must be a string or null.`);
	return value;
};
const nullableCount = (value: unknown, key: string): number | null | undefined => {
	if (value === undefined || value === null) return value;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw error(400, `${key} must be a whole number of zero or more, or null.`);
	return value;
};

const PROJECT_KEYS = ['name', 'start_date', 'end_date', 'notes', 'pretix_event_slug', 'pretix_checkin_list_id', 'fee_per_ticket_minor', 'tickets_sold', 'check_outs'];
/** Wire (snake_case) project fields, each only when supplied. */
function projectFields(args: Record<string, unknown>): Partial<ProjectInput> {
	const out: Partial<ProjectInput> = {};
	if (args.name !== undefined) { if (typeof args.name !== 'string') throw error(400, 'name must be a string.'); out.name = args.name; }
	if (args.notes !== undefined) { if (typeof args.notes !== 'string') throw error(400, 'notes must be a string.'); out.notes = args.notes; }
	const map: Array<[string, keyof ProjectInput, 'text' | 'count']> = [
		['start_date', 'startDate', 'text'], ['end_date', 'endDate', 'text'], ['pretix_event_slug', 'pretixEventSlug', 'text'],
		['pretix_checkin_list_id', 'pretixCheckinListId', 'count'], ['fee_per_ticket_minor', 'feePerTicketMinor', 'count'], ['tickets_sold', 'ticketsSold', 'count'], ['check_outs', 'checkOuts', 'count']
	];
	for (const [wire, key, kind] of map) {
		const value = kind === 'text' ? nullableText(args[wire], wire) : nullableCount(args[wire], wire);
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

/** Organization for a create call: the narrowed/only one where the member holds the permission. */
function creationOrg(orgs: TxnCtx[], args: Record<string, unknown>, permission: 'ManageProjects' | 'ManagePurposes'): TxnCtx {
	const allowed = selectOrgs(orgs, orgArg(args)).filter((ctx) => ctx.can(permission));
	if (allowed.length === 0) throw error(403, 'Delegated scope or member permission denied.');
	if (allowed.length > 1) throw error(400, 'Several organizations allow this: pass org (slug or ID from list_organizations).');
	return allowed[0]!;
}

async function aiAudit(ctx: TxnCtx, c: Credential, action: string, target: string) {
	await exec(ctx.db, `INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) VALUES(NULL,?1,?2,?3,'committed',?4,'AI',?5,?6)`, [ctx.org.id, action, target, nowMs(), c.userId ?? null, c.clientId]);
}
const result = (ctx: TxnCtx, extra: Record<string, unknown>) => ({ actorType: 'AI', onBehalfOf: ctx.user.name, org: orgRef(ctx), ...extra });

/** Runs one project tool. Reads return the wrapped `{actorType, data}` plus the organizations touched (audited by the caller). */
export async function mcpProjects(event: RequestEvent, c: Credential, orgs: TxnCtx[], name: string, args: Record<string, unknown>): Promise<{ payload: unknown; touched: TxnCtx[] }> {
	const tool = toolByName(name)!;
	if (tool.scope && !c.scopes?.includes(tool.scope)) throw error(403, 'Delegated scope denied.');
	const read = tool.kind === 'read';
	if (name === 'list_projects') {
		only(args, []);
		const chosen = selectOrgs(orgs, orgArg(args));
		const lists = await Promise.all(chosen.map(async (ctx) => ({ ctx, projects: await listProjects(ctx) })));
		return {
			payload: { actorType: 'AI', data: { entries: lists.flatMap(({ ctx, projects }) => projects.map((p) => ({ org: orgRef(ctx), ...p }))), organizations: lists.map(({ ctx, projects }) => ({ org: orgRef(ctx), total: projects.length, canManage: ctx.can('ManageProjects') })) } },
			touched: chosen
		};
	}
	if (name === 'project_details') {
		only(args, ['id']);
		const projectId = id(args, 'id', 'project');
		const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'projects', projectId);
		if (!ctx) throw error(404, 'Project not found.');
		const p = await projectDetail(ctx, projectId);
		const source = p.pretixEventSlug && p.pretixCheckinListId !== null ? 'pretix' : p.feePerTicketMinor !== null && p.ticketsSold !== null ? 'manual' : null;
		const data = {
			org: orgRef(ctx), id: p.id, name: p.name, startDate: p.startDate, endDate: p.endDate, notes: p.notes,
			moneyInMinor: p.moneyInMinor, moneyOutMinor: p.moneyOutMinor, netMinor: p.netMinor, purposes: p.purposes,
			ticketing: { source, pretixEventSlug: p.pretixEventSlug, pretixCheckinListId: p.pretixCheckinListId, feePerTicketMinor: p.feePerTicketMinor, ticketsSold: p.ticketsSold, checkOuts: p.checkOuts, syncedAt: p.syncedAt },
			createdAt: p.createdAt, updatedAt: p.updatedAt, can: p.can
		};
		return { payload: { actorType: 'AI', data }, touched: [ctx] };
	}
	if (read) throw error(400, 'Unknown tool.');

	// ---- writes
	if (name === 'create_project') {
		only(args, PROJECT_KEYS);
		const ctx = creationOrg(orgs, args, 'ManageProjects');
		const fields = projectFields(args);
		const projectId = await createProject(ctx, { ...fields, name: fields.name ?? '' });
		await aiAudit(ctx, c, 'ai.mcp.project_create', `project:${projectId}`);
		return { payload: result(ctx, { projectId }), touched: [ctx] };
	}
	if (name === 'update_project') {
		only(args, ['id', ...PROJECT_KEYS]);
		const projectId = id(args, 'id', 'project');
		const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'projects', projectId);
		if (!ctx) throw error(404, 'Project not found.');
		if (!ctx.can('ManageProjects')) throw error(403, 'Delegated scope or member permission denied.');
		const current = await projectDetail(ctx, projectId);
		const base: ProjectInput = { name: current.name, startDate: current.startDate, endDate: current.endDate, notes: current.notes, pretixEventSlug: current.pretixEventSlug, pretixCheckinListId: current.pretixCheckinListId, feePerTicketMinor: current.feePerTicketMinor, ticketsSold: current.ticketsSold, checkOuts: current.checkOuts };
		await updateProject(ctx, projectId, { ...base, ...projectFields(args) });
		await aiAudit(ctx, c, 'ai.mcp.project_update', `project:${projectId}`);
		return { payload: result(ctx, { projectId }), touched: [ctx] };
	}
	if (name === 'set_purpose_project') {
		only(args, ['purpose_id', 'project_id']);
		const purposeId = id(args, 'purpose_id', 'purpose');
		if (args.project_id === undefined) throw error(400, 'project_id is required (a project ID, or null to remove the purpose from its project).');
		const projectId = args.project_id === null ? null : id(args, 'project_id', 'project');
		const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'purposes', purposeId);
		if (!ctx) throw error(404, 'Purpose not found.');
		await setPurposeProject(ctx, purposeId, projectId);
		await aiAudit(ctx, c, 'ai.mcp.purpose_project', `purpose:${purposeId}`);
		return { payload: result(ctx, { purposeId, projectId }), touched: [ctx] };
	}
	if (name === 'create_purpose') {
		only(args, ['name', 'kind', 'project_id']);
		if (typeof args.name !== 'string') throw error(400, 'name must be a string.');
		if (args.kind !== 'income' && args.kind !== 'expense') throw error(400, 'kind must be income or expense.');
		const projectId = args.project_id === undefined ? null : id(args, 'project_id', 'project');
		const ctx = creationOrg(orgs, args, 'ManagePurposes');
		if (projectId !== null) {
			if (!ctx.can('ManageProjects')) throw error(403, 'Delegated scope or member permission denied.');
			if (!(await qOne(ctx.db, 'SELECT 1 AS ok FROM projects WHERE id=?1 AND org_id=?2', [projectId, ctx.org.id]))) throw error(400, 'Choose a project of this organization.');
		}
		const { createPurpose } = await import('./purposes');
		const form = new FormData();
		form.set('name', args.name);
		form.set('kind', args.kind);
		try { await createPurpose(ctx, form); } catch (cause) { if (!isRedirect(cause)) throw cause; }
		const row = await qOne<{ id: number }>(ctx.db, 'SELECT id FROM purposes WHERE org_id=?1 AND kind=?2 AND lower(name)=lower(?3)', [ctx.org.id, args.kind, args.name.trim()]);
		if (!row) throw error(409, 'The purpose was not recorded.');
		if (projectId !== null) await setPurposeProject(ctx, row.id, projectId);
		await aiAudit(ctx, c, 'ai.mcp.purpose_create', `purpose:${row.id}`);
		return { payload: result(ctx, { purposeId: row.id, projectId }), touched: [ctx] };
	}
	// sync_project_ticketing
	only(args, ['id']);
	const projectId = id(args, 'id', 'project');
	const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'projects', projectId);
	if (!ctx) throw error(404, 'Project not found.');
	if (!ctx.can('ManageProjects')) throw error(403, 'Delegated scope or member permission denied.');
	const p = await projectDetail(ctx, projectId);
	let figures: Record<string, unknown>;
	if (p.pretixEventSlug && p.pretixCheckinListId !== null) {
		const r = await syncProjectFromPretix(ctx, {}, projectId);
		figures = { source: 'pretix', collectedMinor: r.collectedMinor, refundOwedMinor: r.refundOwedMinor, paidTicketCount: r.paidTicketCount, checkOutCount: r.checkOutCount, syncedAt: r.syncedAt };
	} else {
		const r = await applyManualTicketFigures(ctx, projectId);
		figures = { source: 'manual', collectedMinor: r.collectedMinor, refundOwedMinor: r.refundOwedMinor, paidTicketCount: null, checkOutCount: null, syncedAt: null };
	}
	await aiAudit(ctx, c, 'ai.mcp.project_sync', `project:${projectId}`);
	return { payload: result(ctx, { projectId, ...figures }), touched: [ctx] };
}
