// Shared purpose write plumbing: audit rows, revision CAS commit, guarded creation.
import { nowMs } from '../db';
import type { TxnCtx } from '../txns';
import type { PurposeKind } from '#lib/purposes.ts';
import type { D1Database, D1PreparedStatement } from '#lib/d1.ts';
import type { PurposeRow } from './rows';

export function purposeAuditStatement(
	ctx: TxnCtx,
	p: PurposeRow,
	actorId: number,
	action: string,
	newStatus: string,
	details: unknown,
	token: string
): D1PreparedStatement {
	return ctx.db
		.prepare(
			'INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) SELECT ?1,?2,?3,?4,?5,?6,?7,?8 WHERE EXISTS (SELECT 1 FROM purposes WHERE id=?2 AND org_id=?1 AND mutation_token=?9)'
		)
		.bind(ctx.org.id, p.id, actorId, action, p.status, newStatus, JSON.stringify(ctx.delegation ? { actor: `via AI client on behalf of ${ctx.user.name}`, clientId:ctx.delegation.clientId, details } : details), nowMs(), token);
}

export async function commitPurposeMutation(ctx: TxnCtx, id: number, token: string, statements: D1PreparedStatement[]): Promise<boolean> {
 if(ctx.delegation){
 statements.unshift(ctx.db.prepare(`INSERT INTO mcp_write_guard(valid) SELECT CASE WHEN EXISTS(
 SELECT 1 FROM mcp_grants g JOIN memberships m ON m.user_id=g.user_id AND m.org_id=?3 JOIN roles r ON r.id=m.role_id AND r.org_id=m.org_id
 WHERE g.id=?1 AND g.user_id=?2 AND (g.org_id=?3 OR g.all_orgs=1) AND g.client_id=?4 AND g.revoked_at IS NULL AND m.removed_at IS NULL AND m.invited=0
 AND EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.grant_id=g.id AND t.token_hash=?5 AND t.expires_at>?6)
 AND EXISTS(SELECT 1 FROM json_each(g.scope_json) WHERE value='purposes:write')
 AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ApproveTransactions')
 AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ViewTransactions')
 AND NOT EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ExplainOwnActions')) THEN 1 ELSE 0 END`).bind(ctx.delegation.grantId,ctx.user.id,ctx.org.id,ctx.delegation.clientId,ctx.delegation.tokenHash,nowMs()));
 statements.push(ctx.db.prepare(`INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) SELECT NULL,?1,'ai.mcp.purpose_review',?2,'committed',?3,'AI',?4,?5 WHERE EXISTS(SELECT 1 FROM purposes WHERE id=?6 AND org_id=?1 AND mutation_token=?7)`).bind(ctx.org.id,`purpose:${id}`,nowMs(),ctx.user.id,ctx.delegation.clientId,id,token));
 }
	statements.push(
		ctx.db.prepare('SELECT mutation_token=?1 AS won FROM purposes WHERE id=?2 AND org_id=?3').bind(token, id, ctx.org.id)
	);
	const results = await ctx.db.batch<{ won: number }>(statements);
	const probe = results[results.length - 1]?.results ?? [];
	return probe[0]?.won === 1;
}

/** Atomically guarded purpose creation: the name is unique per (org, kind)
 * case-insensitively, enforced in the INSERT itself so concurrent creators
 * cannot both win (legacy migrated duplicates are preserved by NOT imposing
 * a unique index). Returns the new id, or null when the name already exists. */
export const INSERT_PURPOSE_GUARDED_SQL = `INSERT INTO purposes (org_id, name, kind, created_by_membership_id, created_at, updated_at)
SELECT ?1, ?2, ?3, ?4, ?5, ?5 WHERE NOT EXISTS (
  SELECT 1 FROM purposes WHERE org_id = ?1 AND kind = ?3 AND lower(name) = lower(?2)
) RETURNING id`;

export async function createPurposeRow(
	db: D1Database,
	orgId: number,
	name: string,
	kind: PurposeKind,
	createdBy: number
): Promise<number | null> {
	const row = await db.prepare(INSERT_PURPOSE_GUARDED_SQL).bind(orgId, name, kind, createdBy, nowMs()).first<{ id: number }>();
	return row?.id ?? null;
}

/** Reopens an approved/submitted expense purpose after a substantive edit. */
function reopenStatement(ctx: TxnCtx, purposeId: number, previousStatus: string, token: string, actorId: number): D1PreparedStatement[] {
	return [
		ctx.db
			.prepare(
				"UPDATE purposes SET status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note='',updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND status IN ('approved','submitted','changes_requested') AND EXISTS (SELECT 1 FROM allocations WHERE purpose_id=?3 AND transaction_id IN (SELECT id FROM transactions WHERE mutation_token=?2))"
			)
			.bind(nowMs(), token, purposeId, ctx.org.id)
	];
	// ponytail: the purpose audit row for the reopen is written by the caller,
	// which knows the triggering action; the shared statement only resets status.
	void previousStatus;
	void actorId;
}
