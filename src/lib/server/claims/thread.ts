// The per-claim thread between the claimant and the owning organization (plan §3.1, §3.7).
// It opens when an organization owns the claim (a pooled claim has nobody to talk to, and pool
// reviewers never see it) and closes when the claim is declined, expired or withdrawn.
// A claimant message on a claim with requested changes restarts the 30-day clock and the
// day-23 reminder, "whichever is later" than the change request.

import { CLAIM_MESSAGE_MAX_LENGTH, changesExpiresAtMs } from '#lib/claims.ts';
import { qAll } from '../db';
import { randomHex } from '../tokens';
import { accessibleClaim, memberAccess, orgApproverUserIds } from './access';
import { actorTypeOf, clockOf, type ClaimActor, type ClaimsEnv } from './env';
import { ClaimError } from './errors';
import { claimMessageRecord, type ClaimMessageRecord } from './records';
import type { ClaimMessageRow } from './rows';
import { commitClaimBatch, outboxStatements } from './statements';

export interface PostMessageInput {
	claimId: number;
	/** Restricted Markdown. */
	body: string;
}

/**
 * Posts a message as the claimant or as a ViewTransactions member of the owning organization.
 * Queues a `claim_message` row to the other side: the claimant's message goes to the owning
 * organization's approvers, a member's to the claimant.
 */
export async function postClaimMessage(env: ClaimsEnv, actor: ClaimActor, input: PostMessageInput): Promise<void> {
	const now = clockOf(env);
	const found = await accessibleClaim(env.db, actor.userId, input.claimId);
	if (!found) throw new ClaimError('not_found', 'Claim not found.');
	const { claim, capabilities } = found;
	if (!capabilities.canPostMessage) {
		throw new ClaimError(capabilities.role === 'pool_reviewer' ? 'forbidden' : 'thread_closed', 'This claim\'s thread is not open for messages.');
	}
	const body = input.body.trim();
	if (body === '' || Array.from(body).length > CLAIM_MESSAGE_MAX_LENGTH) {
		throw new ClaimError('invalid_message', `Write a message of 1 to ${CLAIM_MESSAGE_MAX_LENGTH} characters.`);
	}
	const fromClaimant = capabilities.role === 'claimant';
	const orgId = claim.org_id!;
	let membershipId: number | null = null;
	if (!fromClaimant) {
		const access = await memberAccess(env.db, actor.userId, orgId);
		membershipId = access?.membershipId ?? null;
		if (membershipId === null) throw new ClaimError('forbidden', 'You cannot post on this claim.');
	}
	const recipients = fromClaimant ? await orgApproverUserIds(env.db, orgId, actor.userId) : [claim.claimant_user_id];
	const token = randomHex(24);
	const won = await commitClaimBatch(
		env.db,
		[
			env.db
				.prepare(
					`UPDATE claims SET mutation_token=?1,updated_at=?2,
					 expires_at=CASE WHEN status='changes_requested' AND ?3=1 THEN MAX(COALESCE(expires_at,0),?4) ELSE expires_at END,
					 reminded_at=CASE WHEN status='changes_requested' AND ?3=1 THEN NULL ELSE reminded_at END
					 WHERE id=?5 AND org_id IS NOT NULL AND status NOT IN ('declined','expired','withdrawn')`
				)
				.bind(token, now, fromClaimant ? 1 : 0, changesExpiresAtMs(now), claim.id),
			env.db
				.prepare(
					`INSERT INTO claim_messages(claim_id,author_user_id,author_membership_id,body_md,actor_type,created_at)
					 SELECT c.id,?1,?2,?3,?4,?5 FROM claims c WHERE c.mutation_token = ?6`
				)
				.bind(actor.userId, membershipId, body, actorTypeOf(actor), now, token),
			...outboxStatements(env.db, token, now, 'claim_message', recipients, orgId)
		],
		token
	);
	if (won === null) throw new ClaimError('thread_closed', 'This claim\'s thread is not open for messages.');
}

/** The thread, oldest first. Claimant and owning-organization members only; anyone else gets not_found. */
export async function listClaimMessages(env: Pick<ClaimsEnv, 'db'>, userId: string, claimId: number): Promise<ClaimMessageRecord[]> {
	const found = await accessibleClaim(env.db, userId, claimId);
	if (!found || !found.capabilities.canReadThread) throw new ClaimError('not_found', 'Claim not found.');
	const rows = await qAll<ClaimMessageRow & { author_name: string }>(
		env.db,
		`SELECT m.*, u.name AS author_name FROM claim_messages m JOIN users u ON u.id = m.author_user_id WHERE m.claim_id = ?1 ORDER BY m.id`,
		[claimId]
	);
	return rows.map(claimMessageRecord);
}
