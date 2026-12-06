// Statement builders shared by the claim write services. Every follow-up of a
// compare-and-swap UPDATE is guarded by the claim's `mutation_token` (a random
// value written by that UPDATE only), so a losing racer writes no event, no
// outbox row and no audit row. The token is unique, so statements look the claim
// up by it alone: a first submission does not know its id yet.

import type { D1Database, D1PreparedStatement } from '#lib/d1.ts';
import type { ClaimFileKind, ClaimOutboxKind, ClaimStatus } from '#lib/claims.ts';
import { actorTypeOf, type ClaimActor } from './env';
import type { StoredClaimFile } from './files';

export interface ClaimEventInput {
	action: string;
	previousStatus: ClaimStatus | null;
	newStatus: ClaimStatus | null;
	orgId: number | null;
	details?: Record<string, unknown>;
	/** Adds the claim's current `purpose_id` to the details (known only inside the batch). */
	withPurpose?: boolean;
}

/** `claim_events` row for the claim carrying `token`. `actor` is null for the scheduled job. */
export function eventStatement(db: D1Database, token: string, actor: ClaimActor | null, now: number, event: ClaimEventInput): D1PreparedStatement {
	const details = JSON.stringify(event.details ?? {});
	const detailsSql = event.withPurpose ? "json_patch(?7, json_object('purposeId', c.purpose_id))" : '?7';
	return db
		.prepare(
			`INSERT INTO claim_events(claim_id,actor_user_id,org_id,action,previous_status,new_status,details,actor_type,client_id,created_at)
			 SELECT c.id,?1,?2,?3,?4,?5,${detailsSql},?8,?9,?10 FROM claims c WHERE c.mutation_token = ?6`
		)
		.bind(actor?.userId ?? null, event.orgId, event.action, event.previousStatus, event.newStatus, token, details, actor ? actorTypeOf(actor) : 'human', actor?.clientId ?? null, now);
}

/** Append-only `audit_events` row (committed outcome) for the claim carrying `token`; target is `claim:<id>`. */
export function auditStatement(db: D1Database, token: string, actor: ClaimActor, now: number, orgId: number | null, action: string): D1PreparedStatement {
	const ai = actorTypeOf(actor) === 'AI';
	return db
		.prepare(
			`INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id)
			 SELECT ?1,?2,?3,'claim:'||c.id,'committed',?4,?5,?6,?7 FROM claims c WHERE c.mutation_token = ?8`
		)
		.bind(ai ? null : actor.userId, orgId, action, now, ai ? 'AI' : 'human', ai ? actor.userId : null, actor.clientId ?? null, token);
}

/** `claim_outbox` row for one recipient, for the claim carrying `token`. Delivery (opt-outs, dedup, daily cap) is package E. */
export function outboxStatement(db: D1Database, token: string, now: number, kind: ClaimOutboxKind, toUserId: string, orgId: number | null): D1PreparedStatement {
	return db
		.prepare('INSERT INTO claim_outbox(kind,claim_id,to_user_id,org_id,created_at) SELECT ?1,c.id,?2,?3,?4 FROM claims c WHERE c.mutation_token = ?5')
		.bind(kind, toUserId, orgId, now, token);
}

/** One outbox statement per recipient. */
export const outboxStatements = (db: D1Database, token: string, now: number, kind: ClaimOutboxKind, toUserIds: readonly string[], orgId: number | null): D1PreparedStatement[] =>
	toUserIds.map((userId) => outboxStatement(db, token, now, kind, userId, orgId));

/**
 * Runs the batch with a final probe and reports the claim id when this call's UPDATE
 * (or INSERT) won, null when it lost the race or a guard rejected it.
 */
export async function commitClaimBatch(db: D1Database, statements: D1PreparedStatement[], token: string): Promise<number | null> {
	const probe = db.prepare('SELECT id FROM claims WHERE mutation_token = ?1').bind(token);
	const results = await db.batch<{ id: number }>([...statements, probe]);
	const rows = results[results.length - 1]?.results ?? [];
	return rows[0]?.id ?? null;
}

/** `claim_files` row (receipt or transfer proof) for the claim carrying `token`. */
export function claimFileStatement(db: D1Database, token: string, kind: ClaimFileKind, stored: StoredClaimFile, uploadedByUserId: string, now: number): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO claim_files(claim_id,kind,r2_key,sha256,filename,content_type,size_bytes,superseded,uploaded_by_user_id,created_at)
			 SELECT c.id,?1,?2,?3,?4,?5,?6,0,?7,?8 FROM claims c WHERE c.mutation_token = ?9`
		)
		.bind(kind, stored.key, stored.sha256, stored.filename, stored.contentType, stored.sizeBytes, uploadedByUserId, now, token);
}
