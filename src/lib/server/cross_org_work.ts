import { tenantContext, type CtxEvent, type LoginState, type MemberRow, type OrgRow, type RoleRow, type TenantContext } from './auth';
import { qAll } from './db';
import { orgLogoUrl } from './org_logo';
import { myWork, myWorkTotal } from './my_work';
import type { ExpenseReview } from './expense_reviews';
import { claimNav } from './claims/nav';
import { listOwnClaims } from './claims/pool';

// Combined My work across every organization the signed-in user has joined.
//
// Isolation rule: each organization is evaluated through its own
// TenantContext, built from that organization's membership and role rows only
// (see `tenantContext`). Nothing is pooled across organizations before
// permissions are evaluated, so a permission held in org A grants nothing in
// org B, and a removed or merely invited membership contributes nothing.
//
// Cost rule: three queries resolve every organization context (orgs, members,
// roles — batched with json_each), then each organization runs the existing
// fixed-size `myWork` pipeline. Total queries are `3 + k * c` for `k`
// organizations, independent of transaction volume.

/** `logoUrl` is the relative public logo path, or null. */
export interface OrgRef { id: number; slug: string; name: string; logoUrl: string | null }
export interface OrgWorkCount extends OrgRef { myWorkCount: number }

export type WorkItemKind = 'explain' | 'ready' | 'review' | 'import' | 'waiting';

export interface CrossOrgWorkItem {
	org: OrgRef;
	kind: WorkItemKind;
	/** Link into the owning organization, e.g. `/org/<slug>/transactions/12`. */
	href: string;
	title: string;
	subtitle: string;
	date: string | null;
	amountMinor: number | null;
	/** True only for review items the viewer may decide in THIS organization. */
	viewerCanDecide: boolean;
	/** Counted in the organization's My work badge (waiting items are not). */
	counted: boolean;
}

export type OrgWork = Awaited<ReturnType<typeof myWork>>;

export interface OrgWorkGroup {
	org: OrgRef;
	/** `null` when the membership grants no My work access in this organization. */
	work: OrgWork | null;
	myWorkCount: number;
	items: CrossOrgWorkItem[];
}

export interface CrossOrgWork {
	groups: OrgWorkGroup[];
	items: CrossOrgWorkItem[];
	/** Per-organization counts for the org switcher; includes zero-count orgs. */
	orgs: OrgWorkCount[];
	total: number;
}

const ids = (list: number[]) => JSON.stringify(list);

/** Tenant contexts for every joined (active, accepted) membership of the user,
 * in organization-name order. Three queries regardless of organization count. */
export async function userTenantContexts(login: LoginState): Promise<TenantContext[]> {
	const orgs = await qAll<OrgRow>(
		login.db,
		`SELECT o.* FROM organizations o JOIN memberships m ON m.org_id = o.id
		 WHERE m.user_id = ?1 AND m.removed_at IS NULL AND m.invited = 0 ORDER BY o.name, o.id`,
		[login.user.id]
	);
	if (orgs.length === 0) return [];
	const orgIds = ids(orgs.map((org) => org.id));
	const [members, roles] = await Promise.all([
		qAll<MemberRow>(
			login.db,
			`SELECT m.id, m.org_id, m.user_id, m.role_id, m.handle, m.created_at, m.removed_at, m.invited, u.name, u.email
			 FROM memberships m JOIN users u ON u.id = m.user_id
			 WHERE m.org_id IN (SELECT value FROM json_each(?1)) ORDER BY m.id`,
			[orgIds]
		),
		qAll<RoleRow>(
			login.db,
			'SELECT id, org_id, name, permissions FROM roles WHERE org_id IN (SELECT value FROM json_each(?1)) ORDER BY id',
			[orgIds]
		)
	]);
	return orgs.map((org) =>
		tenantContext(login, org, members.filter((row) => row.org_id === org.id), roles.filter((row) => row.org_id === org.id))
	);
}

function itemsOf(org: OrgRef, work: OrgWork): CrossOrgWorkItem[] {
	const base = `/org/${encodeURIComponent(org.slug)}`;
	const item = (fields: Omit<CrossOrgWorkItem, 'org' | 'viewerCanDecide' | 'counted'> & Partial<Pick<CrossOrgWorkItem, 'viewerCanDecide' | 'counted'>>): CrossOrgWorkItem =>
		({ org, viewerCanDecide: false, counted: true, ...fields });
	const items: CrossOrgWorkItem[] = [];
	for (const task of work.explain) {
		items.push(item({
			kind: 'explain',
			href: work.restricted
				? `${base}/actions/${task.id}`
				: task.purposeId ? `${base}/purposes/${task.purposeId}` : `${base}/transactions/${task.id}${task.income ? '?tab=notes' : ''}`,
			title: task.counterparty,
			subtitle: [task.purposeName ?? task.pocketName, task.badge].filter(Boolean).join(' · '),
			date: task.date,
			amountMinor: 'amountMinor' in task ? (task.amountMinor as number | null) : null
		}));
	}
	for (const task of work.ready) {
		items.push(item({ kind: 'ready', href: `${base}/transactions/${task.id}`, title: task.counterparty, subtitle: task.pocketName, date: task.date, amountMinor: task.amountMinor }));
	}
	for (const task of work.review) {
		items.push(item({
			kind: 'review', href: `${base}/transactions/${task.txnId}`, title: task.counterparty, subtitle: task.pocketName,
			date: task.txnDate, amountMinor: task.amountMinor, viewerCanDecide: (task.review as ExpenseReview).viewerCanDecide
		}));
	}
	for (const batch of work.imports) {
		items.push(item({ kind: 'import', href: `${base}/imports/${batch.id}`, title: batch.filename || 'Statement import', subtitle: `Batch #${batch.id} · ${batch.status}`, date: null, amountMinor: null }));
	}
	for (const task of work.waiting) {
		items.push(item({ kind: 'waiting', href: `${base}/transactions/${task.id}`, title: `Expense #${task.id}`, subtitle: task.names.length ? `Waiting for ${task.names.join(', ')}` : 'Waiting for a reviewer', date: null, amountMinor: null, counted: false }));
	}
	return items;
}

/** Combined My work for the signed-in user across all joined organizations. */
export async function crossOrgWork(login: LoginState): Promise<CrossOrgWork> {
	const contexts = await userTenantContexts(login);
	const groups = await Promise.all(contexts.map(async (ctx): Promise<OrgWorkGroup> => {
		const org: OrgRef = { id: ctx.org.id, slug: ctx.org.slug, name: ctx.org.name, logoUrl: orgLogoUrl(ctx.org) };
		// Same gate as the org's My work page and its badge.
		if (!ctx.can('ViewTransactions') && !ctx.can('ExplainOwnActions')) return { org, work: null, myWorkCount: 0, items: [] };
		const work = await myWork(ctx);
		return { org, work, myWorkCount: myWorkTotal(work), items: itemsOf(org, work) };
	}));
	return {
		groups,
		items: groups.flatMap((group) => group.items),
		orgs: groups.map((group) => ({ ...group.org, myWorkCount: group.myWorkCount })),
		total: groups.reduce((sum, group) => sum + group.myWorkCount, 0)
	};
}

/** Org switcher data: `{id, slug, name, myWorkCount}` for each joined org. */
export async function orgWorkCounts(login: LoginState): Promise<OrgWorkCount[]> {
	return (await crossOrgWork(login)).orgs;
}

const perRequest = new WeakMap<object, Promise<CrossOrgWork>>();

/** `crossOrgWork` computed at most once per HTTP request, so a layout load and
 * a page load that both need it share one evaluation. */
export function crossOrgWorkOnce(event: Pick<CtxEvent, 'request'>, login: LoginState): Promise<CrossOrgWork> {
	let pending = perRequest.get(event.request);
	if (!pending) {
		pending = crossOrgWork(login);
		perRequest.set(event.request, pending);
		pending.catch(() => perRequest.delete(event.request));
	}
	return pending;
}

// ---- Reimbursement claims in My work ----
// Claims belong to a person, not an organization, so they sit beside the
// per-organization groups: the viewer's own claims that need a revision, and
// (for pool reviewers) how many pooled claims still wait for them.

export interface ClaimWorkItem {
	id: number;
	/** The claim description, as the claimant wrote it. */
	title: string;
	amountMinor: number;
	purchaseDate: string;
	/** Link to the claimant's claim page. */
	href: string;
	/** The owning organization, named only once one owns the claim (ADR 0012 §6). */
	orgName: string | null;
}

export interface ClaimWork {
	/** Own claims in "Perlu revisi", newest first. */
	needsRevision: ClaimWorkItem[];
	reviewer: boolean;
	/** Waiting pooled claims the viewer has not ignored, never their own. */
	poolCount: number;
	/** What the My work total adds: own claims to revise plus pooled claims waiting. */
	count: number;
}

export async function claimWork(login: LoginState): Promise<ClaimWork> {
	const [own, nav] = await Promise.all([listOwnClaims(login.db, login.user.id), claimNav(login.db, login.user.id)]);
	const needsRevision = own
		.filter(({ claim }) => claim.status === 'changes_requested')
		.map(({ claim, orgName }): ClaimWorkItem => ({
			id: claim.id, title: claim.description, amountMinor: claim.amountMinor, purchaseDate: claim.purchaseDate, href: `/reimburse/${claim.id}`, orgName
		}));
	return { needsRevision, reviewer: nav.reviewer, poolCount: nav.poolCount, count: needsRevision.length + nav.poolCount };
}
