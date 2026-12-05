import { error } from '@sveltejs/kit';
import { qAll, qOne } from './db';
import { filteredLedgerPage, counterpartyDisplay, statusLabel } from './ledger';
import { readListData } from './list_data';
import { expenseReview } from './expense_reviews';
import { parseListFilters } from './list_filters';
import { purposeStatusLabel } from '#lib/purposes.ts';
import { orgArg, orgRef, orgSummary, recordOrg, selectOrgs, viewerOf } from './mcp_orgs';
import type { TxnCtx } from './txns';
import type { Credential } from './mcp';

export const READ_TOOLS = ['list_organizations', 'finance_summary', 'transaction_details', 'list_transactions', 'list_purposes', 'purpose_details'] as const;
export const READ_SCOPE: Record<string, string | null> = {
	list_organizations: null, finance_summary: 'finance:read', transaction_details: 'finance:read', list_transactions: 'finance:read', list_purposes: 'purposes:read', purpose_details: 'purposes:read'
};
const PAGE = 50;
const ID_FILTERS = 'tag, responsible, actor and purpose filters use organization-specific IDs; pass org to use them.';

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function only(args: Record<string, unknown>, allowed: string[], message: string) {
	if (Object.keys(args).some((key) => !allowed.includes(key))) throw error(400, message);
}
function idArg(args: Record<string, unknown>, what: string): number {
	if (!Number.isSafeInteger(args.id) || Number(args.id) < 1) throw error(400, `Valid ${what} ID required.`);
	return Number(args.id);
}

/** Runs one read tool across the connection's accessible organizations.
 * `orgs` is the live accessible set; `touched` lists organizations whose data was read. */
export async function mcpRead(credential: Credential, orgs: TxnCtx[], name: string, args: Record<string, unknown>): Promise<{ data: unknown; touched: TxnCtx[] }> {
	const scope = READ_SCOPE[name];
	if (scope && !credential.scopes?.includes(scope)) throw error(403, 'Delegated scope or member permission denied.');
	if (name === 'list_organizations') {
		only(args, [], 'list_organizations takes no arguments.');
		return { data: { organizations: orgs.map(orgSummary) }, touched: [] };
	}
	if (name === 'finance_summary') {
		only(args, ['org'], 'Only the optional org argument is accepted.');
		const chosen = selectOrgs(orgs, orgArg(args));
		const filters = parseListFilters(new URLSearchParams());
		// Per-organization summaries only: amounts in different organizations are never combined.
		const organizations = await Promise.all(chosen.map(async (ctx) => ({ org: orgRef(ctx), summary: (await filteredLedgerPage(ctx.db, ctx.org.id, filters, viewerOf(ctx))).summary })));
		return { data: { ...(organizations.length === 1 ? organizations[0] : {}), organizations }, touched: chosen };
	}
	if (name === 'transaction_details') {
		only(args, ['org', 'id'], 'Only id and the optional org argument are accepted.');
		const id = idArg(args, 'transaction');
		const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'transactions', id);
		if (!ctx) throw error(404, 'Transaction not found');
		const viewer = viewerOf(ctx);
		const entry = (await readListData(ctx.db, ctx.org.id, viewer)).entries.find((t) => t.id === id && !t.suppressed);
		if (!entry) throw error(404, 'Transaction not found');
		const detail = await qOne<{ explanation: string; revision: number }>(ctx.db, 'SELECT explanation,revision FROM transactions WHERE org_id=?1 AND id=?2', [ctx.org.id, id]);
		const tags = await qAll(ctx.db, 'SELECT g.id,g.name FROM tags g JOIN transaction_tags tt ON tt.tag_id=g.id AND tt.org_id=g.org_id WHERE tt.org_id=?1 AND tt.transaction_id=?2 ORDER BY g.id', [ctx.org.id, id]);
		return { data: { org: orgRef(ctx), ...entry, counterparty: counterpartyDisplay(entry.counterparty), statusLabel: statusLabel(entry.status, entry.status === 'needs_details'), ...detail, tags, review: await expenseReview(ctx.db, ctx.org.id, id, viewer.membershipIds) }, touched: [ctx] };
	}
	if (name === 'purpose_details') {
		only(args, ['org', 'id'], 'Only id and the optional org argument are accepted.');
		const id = idArg(args, 'purpose');
		const ctx = await recordOrg(selectOrgs(orgs, orgArg(args)), 'purposes', id);
		if (!ctx) throw error(404, 'Purpose not found');
		const detail = await (await import('./purposes')).purposeDetail(ctx, id);
		const entry = (await readListData(ctx.db, ctx.org.id, viewerOf(ctx))).purposeEntries.find((p) => p.id === id)!;
		return { data: { org: orgRef(ctx), ...detail, status: entry.status, statusLabel: purposeStatusLabel(entry.status === 'pending_review' ? 'submitted' : entry.status, false), tone: entry.tone }, touched: [ctx] };
	}
	// list_transactions / list_purposes
	only(args, ['org', 'filters'], 'Only filters and the optional org argument are accepted.');
	if (args.filters !== undefined && (typeof args.filters !== 'string' || args.filters.length > 4000)) throw error(400, 'filters must be a ledger query string.');
	const chosen = selectOrgs(orgs, orgArg(args));
	const filters = parseListFilters(new URLSearchParams((args.filters as string | undefined) ?? ''));
	if (chosen.length > 1 && (filters.tag.length || filters.responsible.length || filters.actor.length || filters.purpose.length)) throw error(400, ID_FILTERS);
	// Global page N is drawn from the first N*PAGE rows of every organization.
	const take = Math.min(filters.page, 1000) * PAGE;
	const flat = { ...filters, page: 1 };
	if (name === 'list_purposes') {
		const { filteredPurposesPage } = await import('./purposes');
		const pages = await Promise.all(chosen.map(async (ctx) => ({ ctx, page: await filteredPurposesPage(ctx, flat, take) })));
		const merged = pages.flatMap(({ ctx, page }) => page.entries.map((entry) => ({ org: orgRef(ctx), ...entry })))
			.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.name.toLowerCase(), b.name.toLowerCase()) || a.org.id - b.org.id || a.id - b.id);
		const { q, kind, status, responsible, tag, min, max } = pages[0]?.page.selection ?? flat as any;
		return { data: { ...paged(merged, pages.reduce((sum, { page }) => sum + page.total, 0), filters.page), selection: { q, kind, status, responsible, tag, min, max, page: filters.page }, ...single(pages), organizations: pages.map(({ ctx, page }) => ({ org: orgRef(ctx), total: page.total, summary: page.summary, filterOptions: page.filterOptions, canCreate: page.canCreate })) }, touched: chosen };
	}
	const pages = await Promise.all(chosen.map(async (ctx) => ({ ctx, page: await filteredLedgerPage(ctx.db, ctx.org.id, flat, viewerOf(ctx), take) })));
	const merged = pages.flatMap(({ ctx, page }) => page.entries.map((entry) => ({ org: orgRef(ctx), ...entry })))
		.sort((a, b) => cmp(b.date, a.date) || cmp(b.time ?? '', a.time ?? '') || a.org.id - b.org.id || b.id - a.id);
	return { data: { ...paged(merged, pages.reduce((sum, { page }) => sum + page.total, 0), filters.page), selection: { ...(pages[0]?.page.selection ?? flat), page: filters.page }, ...single(pages), organizations: pages.map(({ ctx, page }) => ({ org: orgRef(ctx), total: page.total, summary: page.summary, filterOptions: page.filterOptions })) }, touched: chosen };
}

/** Exactly one organization in scope: keep the classic top-level summary/filterOptions. Never combined across organizations. */
function single(pages: Array<{ page: { summary: unknown; filterOptions: unknown } }>) {
	return pages.length === 1 ? { summary: pages[0]!.page.summary, filterOptions: pages[0]!.page.filterOptions } : {};
}

function paged<T>(merged: T[], total: number, requested: number) {
	const pageCount = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(requested, pageCount);
	return { entries: merged.slice((page - 1) * PAGE, page * PAGE), total, pageCount, page, hasNext: page < pageCount };
}
