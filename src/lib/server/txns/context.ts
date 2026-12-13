// Request context for the transaction journey: TxnCtx, org/membership resolution, form-action preamble.
import { error } from '@sveltejs/kit';
import { assertSameOrigin, assertFormCsrf, bindings, requireLogin, type UserRow } from '../auth';
import type { Session } from '../session';
import { permissionsFor, type Permission } from '../permissions';
import { memActive, memsOfOrg, orgBySlug, rolesOfOrg, type MemRow, type OrgRow, type RoleRow } from '../rows';
import { scheduleDelivery } from '../notification_mail';

/** Everything the journey handlers need: identity, org rows (including the
 * notification and income-role columns auth.ts's narrower type omits), fresh
 * membership/role rows, and the acting permission set. */
export interface TxnCtx {
	/** Server-created delegation only; never populated from forms. */
	delegation?: { clientId: string; grantId: string; scope: string; tokenHash: string };
	config: import('../auth').AppConfig;
	session: Session;
	user: UserRow;
	db: import('#lib/d1.ts').D1Database;
	/** Worker bindings (DOCUMENTS bucket for evidence upload/download). */
	env: import('#lib/d1.ts').Bindings;
	org: OrgRow;
	memberRows: MemRow[];
	roleRows: RoleRow[];
	can(permission: Permission): boolean;
	/** Schedule outbox email delivery for this org after queueing notices
	 * (notification_mail.ts scheduleDelivery); set by requireOrg. Resolves to
	 * whether email delivery is enabled; never throws. */
	deliverMail?: () => Promise<boolean>;
}

export const memberRefs = (memberRows: readonly MemRow[]) =>
	memberRows.map((row) => ({ userId: row.user_id, roleId: row.role_id, active: row.removed_at === null }));

export const roleRefs = (roleRows: readonly RoleRow[]) => roleRows.map((row) => ({ id: row.id, permissions: row.permissions }));

function buildCtx(
	config: import('../auth').AppConfig,
	session: Session,
	user: UserRow,
	db: import('#lib/d1.ts').D1Database,
	env: import('#lib/d1.ts').Bindings,
	org: OrgRow,
	memberRows: MemRow[],
	roleRows: RoleRow[]
): TxnCtx {
	const permissions = permissionsFor(memberRefs(memberRows), roleRefs(roleRows), user.id);
	return {
		config,
		session,
		user,
		db,
		env,
		org,
		memberRows,
		roleRows,
		can: (permission: Permission) => permissions.has(permission)
	};
}

/** Organizer-facing permission wording; mirrors perm_label in
 * src/domain_map.rs and PERMISSION_LABELS in $lib/domain. */
export function permissionLabel(permission: Permission): string {
	const labels: Record<Permission, string> = {
			ExplainOwnActions: 'View and explain assigned Actions only',
		ViewTransactions: 'View transactions',
		CommentTransactions: 'Comment on transactions',
		DocumentTransactions: 'Document transactions',
		ManagePurposes: 'Manage purposes',
		ManageProjects: 'Manage projects',
		ApproveTransactions: 'Approve or request changes',
		ImportStatements: 'Import statements and manage actor mappings',
		ManageRoles: 'Manage roles',
		ManageMembers: 'Manage members',
		ManageNotifications: 'Manage notifications',
				ViewEmailHistory: 'View email history',
		SuppressNotifications: 'Suppress transaction notifications',
		UpdateStock: 'Update stock'
	};
	return labels[permission];
}

type CtxEvent = Parameters<typeof requireLogin>[0];

/** Active membership of `slug`, optionally requiring one permission. Ports
 * require_active_member (no permission) and require_member (with one) from
 * src/web/mod.rs; the org row is the full row so the income-routing and
 * notification columns are available. */
export async function requireOrg(event: CtxEvent, slug: string, permission?: Permission): Promise<TxnCtx> {
	const login = await requireLogin(event);
	const org = await orgBySlug(login.db, slug);
	if (!org) throw error(404, 'Unknown organization.');
	const memberRows = await memsOfOrg(login.db, org.id);
	const roleRows = await rolesOfOrg(login.db, org.id);
	const mine = memberRows.find((m) => m.user_id === login.user.id);
	if (!mine || !memActive(mine)) {
		throw error(403, 'Active organization membership required.');
	}
	const ctx = buildCtx(login.config, login.session, login.user, login.db, bindings(event.platform), org, memberRows, roleRows);
	if (ctx.can('ExplainOwnActions')) throw error(403, 'Assigned Actions access only.');
	ctx.deliverMail = () => scheduleDelivery(event, ctx.db, ctx.org.id);
	if (permission !== undefined && !ctx.can(permission)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(permission)}”.`);
	}
	return ctx;
}

/** Transaction context for one organization of a cross-org tenant set (see
 * `userTenantContexts`). Permissions come from that organization's own rows
 * only; the caller has already filtered to usable (non-restricted) memberships. */
export function txnCtxOfTenant(event: CtxEvent, tenant: import('../auth').TenantContext): TxnCtx {
	if (tenant.can('ExplainOwnActions')) throw error(403, 'Assigned Actions access only.');
	const ctx = buildCtx(tenant.config, tenant.session, tenant.user, tenant.db, bindings(event.platform), tenant.org as unknown as OrgRow, tenant.memberRows as unknown as MemRow[], tenant.roleRows as unknown as RoleRow[]);
	ctx.can = (permission: Permission) => tenant.permissions.has(permission);
	ctx.deliverMail = () => scheduleDelivery(event, ctx.db, ctx.org.id);
	return ctx;
}

/** Shared action preamble: same-origin, body parse, session CSRF. */
export async function actionForm(event: CtxEvent, session: Session): Promise<FormData> {
	assertSameOrigin(event.request, event.url);
	const form = await event.request.formData();
	assertFormCsrf(form.get('csrf_token'), session);
	return form;
}

// -------------------------------------------------------------- form helpers

/** Numeric route id, or 0 (→ treated as missing) when absent/malformed.
 * Ports the `parse().unwrap_or(0)` id handling of the Rust handlers. */
export function numericPathId(raw: string | undefined): number {
	raw = typeof raw === 'string' && /^[0-9]{1,15}$/.test(raw) ? raw : '';
	return raw === '' ? 0 : Number(raw);
}

export function me(ctx: TxnCtx): MemRow {
	const row = ctx.memberRows.find((m) => m.user_id === ctx.user.id);
	if (!row || !memActive(row)) throw error(403, 'Active organization membership required.');
	return row;
}

export const memName = (ctx: TxnCtx, id: number | null | undefined): string | null =>
	id === null || id === undefined ? null : (ctx.memberRows.find((m) => m.id === id)?.name ?? null);
