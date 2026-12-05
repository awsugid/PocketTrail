// Shared write plumbing: revision CAS, operation-token commit, audit rows, redirects.
import { error, redirect } from '@sveltejs/kit';
import { nowMs } from '../db';
import type { TxnRow } from '../rows';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { me } from './context';
import type { TxnCtx } from './context';
import { formInt } from './forms';

export function destination(ctx: TxnCtx, id: number, message: string): never {
	redirect(303, `/org/${ctx.org.slug}/transactions/${id}?msg=${encodeURIComponent(message)}`);
}

export function requireRevision(form: FormData, t: TxnRow): void {
	if (formInt(form, 'revision') !== t.revision) {
		throw error(409, 'This form is out of date. Reload the transaction before changing or reviewing it.');
	}
}

// ------------------------------------------------------------ mutation commits

export function auditStatement(
	ctx: TxnCtx,
	t: TxnRow,
	action: string,
	status: string,
	details: unknown,
	token: string
): D1PreparedStatement {
	return ctx.db
		.prepare(
			'INSERT INTO transaction_audit (org_id,transaction_id,actor_membership_id,action,previous_status,new_status,details,created_at,actor_type,client_id) SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?10,?11 WHERE EXISTS (SELECT 1 FROM transactions WHERE id=?2 AND org_id=?1 AND mutation_token=?9)'
		)
		.bind(ctx.org.id, t.id, me(ctx).id, action, t.status, status, JSON.stringify(ctx.delegation ? { actor: `AI on behalf of ${ctx.user.name}`, clientId: ctx.delegation.clientId, details } : details), nowMs(), token,ctx.delegation ? 'AI' : 'human',ctx.delegation?.clientId ?? null);
}

/** Transactional audit_events row, committed in the same batch and gated by
 * the operation token so a losing run records nothing. */
export function auditEventStatement(ctx: TxnCtx, id: number, action: string, token: string): D1PreparedStatement {
	return ctx.db
		.prepare(
			"INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) SELECT ?1,?2,?3,?4,'committed',?5,?8,?9,?10 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?6 AND org_id=?2 AND mutation_token=?7)"
		)
		.bind(ctx.delegation ? null : ctx.user.id, ctx.org.id, action, `transaction:${id}`, nowMs(), id, token, ctx.delegation ? 'AI' : 'human', ctx.delegation ? ctx.user.id : null, ctx.delegation?.clientId ?? null);
}

/** Runs one atomic batch and reports whether THIS operation won the revision
 * CAS: the winner probe reads the operation token inside the batch instead of
 * interpreting D1's meta.changes aggregate (triggers inflate that count). */
export async function commitMutation(ctx: TxnCtx, id: number, token: string, statements: D1PreparedStatement[]): Promise<boolean> {
	if (ctx.delegation) {
		// Revalidate at the write transaction boundary; abort rolls back every statement.
		statements.unshift(ctx.db.prepare(`INSERT INTO mcp_write_guard(valid) SELECT CASE WHEN EXISTS(
 SELECT 1 FROM mcp_grants g JOIN memberships m ON m.user_id=g.user_id AND m.org_id=?3 JOIN roles r ON r.id=m.role_id AND r.org_id=m.org_id
 WHERE g.id=?1 AND g.user_id=?2 AND (g.org_id=?3 OR g.all_orgs=1) AND g.client_id=?4 AND g.revoked_at IS NULL AND m.removed_at IS NULL AND m.invited=0
 AND EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.grant_id=g.id AND t.token_hash=?7 AND t.expires_at>?5)
 AND EXISTS(SELECT 1 FROM json_each(g.scope_json) WHERE value=?6)
 AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='DocumentTransactions')
 AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ViewTransactions')
 AND NOT EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ExplainOwnActions')) THEN 1 ELSE 0 END`).bind(ctx.delegation.grantId,ctx.user.id,ctx.org.id,ctx.delegation.clientId,nowMs(),ctx.delegation.scope,ctx.delegation.tokenHash));
	}
	statements.push(
		ctx.db
			.prepare('SELECT mutation_token=?1 AS won FROM transactions WHERE id=?2 AND org_id=?3')
			.bind(token, id, ctx.org.id)
	);
	const results = await ctx.db.batch<{ won: number }>(statements);
	const probe = results[results.length - 1]?.results ?? [];
	return probe[0]?.won === 1;
}
