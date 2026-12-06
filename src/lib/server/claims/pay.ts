// Transfer proof → Paid (plan §3.4). Allowed for the claim's approver (while still an
// active member of the owning organization) or any owning-organization member with
// DocumentTransactions; never the claimant, even if they are a member. Paid is a claim
// fact only: it never approves the payout expense. Proof lives in `claim_files`, never in
// `documents`, so it cannot touch the expense-review triggers.

import type { D1PreparedStatement } from '#lib/d1.ts';
import { randomHex } from '../tokens';
import { accessibleClaim, memberAccess } from './access';
import { clockOf, type ClaimActor, type ClaimsEnv } from './env';
import { ClaimError } from './errors';
import { storeClaimFile, validateClaimUpload, type ClaimUpload } from './files';
import { auditStatement, claimFileStatement, commitClaimBatch, eventStatement, outboxStatement } from './statements';

/** The acting membership may attach proof: in the owning org, active, ViewTransactions, no ExplainOwnActions, and the approver or DocumentTransactions. */
const MAY_ATTACH_PROOF = `EXISTS(SELECT 1 FROM memberships pm JOIN roles pr ON pr.id = pm.role_id AND pr.org_id = pm.org_id
 WHERE pm.id = ?7 AND pm.user_id = ?6 AND pm.org_id = claims.org_id AND pm.removed_at IS NULL AND pm.invited = 0
 AND EXISTS(SELECT 1 FROM json_each(pr.permissions) WHERE value = ?8)
 AND NOT EXISTS(SELECT 1 FROM json_each(pr.permissions) WHERE value = 'ExplainOwnActions')
 AND (claims.decided_by_membership_id = pm.id OR EXISTS(SELECT 1 FROM json_each(pr.permissions) WHERE value = ?9)))`;

export interface MarkPaidInput {
	claimId: number;
	revision: number;
	proof: ClaimUpload;
}

export async function markClaimPaid(env: ClaimsEnv, actor: ClaimActor, input: MarkPaidInput): Promise<void> {
	const now = clockOf(env);
	const found = await accessibleClaim(env.db, actor.userId, input.claimId);
	if (!found) throw new ClaimError('not_found', 'Claim not found.');
	const { claim, capabilities } = found;
	if (claim.claimant_user_id === actor.userId) throw new ClaimError('claimant_cannot_decide', 'You cannot mark your own claim paid.');
	if (claim.revision !== input.revision) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
	if (claim.status !== 'approved') throw new ClaimError('invalid_state', 'Only an approved claim can be marked paid.');
	if (!capabilities.canAttachProof || claim.org_id === null) throw new ClaimError('forbidden', 'You cannot attach transfer proof to this claim.');
	const access = await memberAccess(env.db, actor.userId, claim.org_id);
	if (!access) throw new ClaimError('forbidden', 'You cannot attach transfer proof to this claim.');
	const proof = validateClaimUpload(input.proof);
	const stored = await storeClaimFile(env.documents, claim.id, proof);
	const token = randomHex(24);
	const statements: D1PreparedStatement[] = [
		env.db
			.prepare(
				`UPDATE claims SET status='paid',paid_at=?1,paid_by_membership_id=?7,revision=revision+1,mutation_token=?2,updated_at=?1
				 WHERE id = ?3 AND status = 'approved' AND revision = ?4 AND org_id = ?5 AND claimant_user_id <> ?6 AND ${MAY_ATTACH_PROOF}`
			)
			.bind(now, token, claim.id, input.revision, claim.org_id, actor.userId, access.membershipId, 'ViewTransactions', 'DocumentTransactions'),
		claimFileStatement(env.db, token, 'transfer_proof', stored, actor.userId, now),
		eventStatement(env.db, token, actor, now, { action: 'paid', previousStatus: 'approved', newStatus: 'paid', orgId: claim.org_id }),
		auditStatement(env.db, token, actor, now, claim.org_id, 'claim.paid'),
		outboxStatement(env.db, token, now, 'claim_paid', claim.claimant_user_id, claim.org_id)
	];
	if ((await commitClaimBatch(env.db, statements, token)) === null) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
}
