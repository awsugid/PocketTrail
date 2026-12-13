import { error, type RequestEvent } from '@sveltejs/kit';
import { appConfig, bindings, type LoginState, type UserRow } from './auth';
import { userTenantContexts } from './cross_org_work';
import { newSession } from './session';
import { qOne } from './db';
import { orgLogoUrl } from './org_logo';
import { PERMISSIONS } from './permissions';
import { txnCtxOfTenant, type TxnCtx } from './txns';
import type { Credential } from './mcp';

// Organization coverage of an MCP connection.
//
// A delegated credential covers every organization where the signed-in user
// currently has a joined (active, accepted) membership with transaction access,
// evaluated on each request. Each organization gets its own context built from
// that organization's membership and role rows only, so a permission held in
// one organization is never consulted for another. Legacy grants (all_orgs=0)
// cover exactly their original organization.

export interface McpOrgRef { id: number; slug: string; name: string }
export const orgRef = (ctx: TxnCtx): McpOrgRef => ({ id: ctx.org.id, slug: ctx.org.slug, name: ctx.org.name });

async function delegatedLogin(event: RequestEvent, c: Credential): Promise<LoginState> {
	if (!c.userId || !c.grantId || !c.scopes) throw error(403, 'OAuth delegation required.');
	const config = appConfig(event.platform);
	if (!config.secret) throw error(503, 'Authentication unavailable.');
	const db = bindings(event.platform).DB;
	const user = await qOne<UserRow>(db, 'SELECT id, email, name, google_sub, picture, is_platform_admin, created_at FROM users WHERE id = ?1', [c.userId]);
	if (!user) throw error(403, 'OAuth delegation required.');
	// Verified bearer identity becomes guard identity only inside this server call.
	const session = await newSession(config.secret, c.userId, Math.floor(Date.now() / 1000));
	return { config, session, user, db };
}

/** Organizations this connection can use right now, in organization-name order. */
export async function accessibleOrgs(event: RequestEvent, c: Credential): Promise<TxnCtx[]> {
	const login = await delegatedLogin(event, c);
	return (await userTenantContexts(login))
		.filter((tenant) => tenant.can('ViewTransactions') && !tenant.can('ExplainOwnActions'))
		.filter((tenant) => c.allOrgs || tenant.org.slug === c.orgSlug)
		.map((tenant) => txnCtxOfTenant(event, tenant));
}

/** Optional `org` argument (slug or numeric ID). */
export function orgArg(args: Record<string, unknown>): string | undefined {
	if (args.org === undefined) return undefined;
	const raw = typeof args.org === 'number' && Number.isSafeInteger(args.org) ? String(args.org) : args.org;
	if (typeof raw !== 'string' || !raw.trim() || raw.length > 100) throw error(400, 'org must be an organization slug or ID from list_organizations.');
	return raw.trim();
}

/** Unknown, foreign and unusable organizations are indistinguishable. */
export function selectOrgs(orgs: TxnCtx[], ref: string | undefined): TxnCtx[] {
	if (ref === undefined) return orgs;
	const found = orgs.find((ctx) => ctx.org.slug === ref) ?? (/^[1-9]\d*$/.test(ref) ? orgs.find((ctx) => ctx.org.id === Number(ref)) : undefined);
	if (!found) throw error(404, 'Organization not found.');
	return [found];
}

/** Organization of a record, resolved only among `orgs` (already restricted to
 * the caller's accessible, optionally `org`-narrowed organizations). */
export async function recordOrg(orgs: TxnCtx[], table: 'transactions' | 'purposes' | 'projects', id: number): Promise<TxnCtx | null> {
	const first = orgs[0];
	if (!first) return null;
	const row = await qOne<{ org_id: number }>(first.db, `SELECT org_id FROM ${table} WHERE id = ?1`, [id]);
	return orgs.find((ctx) => ctx.org.id === row?.org_id) ?? null;
}

export function orgSummary(ctx: TxnCtx) {
	const mine = ctx.memberRows.find((m) => m.user_id === ctx.user.id && m.removed_at === null && !m.invited);
	const role = ctx.roleRows.find((r) => r.id === mine?.role_id);
	// Absolute (APP_ORIGIN) so a client outside the browser can fetch it; omitted when
	// the organization has no logo or the deployment origin is not configured.
	const logoUrl = ctx.env.APP_ORIGIN ? orgLogoUrl(ctx.org, ctx.env.APP_ORIGIN) : null;
	return {
		...orgRef(ctx),
		...(logoUrl ? { logoUrl } : {}),
		role: role?.name ?? null,
		permissions: PERMISSIONS.filter((permission) => ctx.can(permission)),
		can: { read: ctx.can('ViewTransactions'), document: ctx.can('DocumentTransactions'), approve: ctx.can('ApproveTransactions') }
	};
}
