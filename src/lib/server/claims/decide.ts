// Approve, request changes, decline and reject (plan §3.2, §3.4; ADR 0012 §4–5).
//
// Pool decisions "take" the claim: Approve and Request changes move it, once and
// for good, into the organization the reviewer chose (first reviewer wins, a
// compare-and-swap on "still waiting in the pool"). Decline in the pool closes it
// for everyone. A resubmitted claim waits in its owning organization, whose
// approvers decide it the same way.
//
// Every rule is also in the SQL of the UPDATE (claimant excluded, the acting
// membership must be in `expense_review_candidates` for the chosen organization,
// status and revision must match), so a stale read can never become a write. All
// follow-up rows are guarded by the claim's mutation token and committed in one batch.

import type { D1PreparedStatement } from '#lib/d1.ts';
import { CLAIM_DECISION_NOTE_MAX_LENGTH, changesExpiresAtMs } from '#lib/claims.ts';
import { qOne } from '../db';
import { randomHex } from '../tokens';
import { accessibleClaim } from './access';
import { clockOf, type ClaimActor, type ClaimsEnv } from './env';
import { ClaimError } from './errors';
import { storeClaimFile, validateClaimUpload, type ClaimUpload } from './files';
import { claimPayoutSnapshot, profilePayout } from './records';
import type { ClaimRow, UserPayoutRow } from './rows';
import { auditStatement, claimFileStatement, commitClaimBatch, eventStatement, outboxStatement } from './statements';

const charLength = (text: string): number => Array.from(text).length;

/** The acting membership must be a reviewer candidate in `?O`: active, joined, ApproveTransactions, not ExplainOwnActions. */
const CANDIDATE_IN_ORG = (org: string, membership: string, user: string) =>
	`EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rc.org_id = ${org} AND rc.membership_id = ${membership} AND rm.user_id = ${user})`;
const CANDIDATE_ANYWHERE = (user: string) =>
	`EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rm.user_id = ${user})`;

/** The actor's reviewer membership in `orgId` (via the same view the SQL guard uses), or null. */
export async function reviewerMembershipId(env: ClaimsEnv, userId: string, orgId: number): Promise<number | null> {
	const row = await qOne<{ membership_id: number }>(
		env.db,
		`SELECT rc.membership_id FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rc.org_id = ?1 AND rm.user_id = ?2`,
		[orgId, userId]
	);
	return row?.membership_id ?? null;
}

const lost = () => new ClaimError('conflict', 'Someone else just decided this claim, or it changed. Reload and try again.');

/** Pre-read shared by every decision: existence (404 for what the actor may not see), claimant exclusion, revision. */
async function loadClaim(env: ClaimsEnv, actor: ClaimActor, claimId: number, revision: number) {
	const found = await accessibleClaim(env.db, actor.userId, claimId);
	if (!found) {
		// A claimant who cannot view their own claim does not exist; everyone else gets the same 404.
		throw new ClaimError('not_found', 'Claim not found.');
	}
	if (found.claim.claimant_user_id === actor.userId) throw new ClaimError('claimant_cannot_decide', 'You cannot decide your own claim.');
	if (found.claim.revision !== revision) throw lost();
	return found;
}

function requireNote(note: string | undefined, required: boolean): string {
	const text = (note ?? '').trim();
	if (required && text === '') throw new ClaimError('note_required', 'Add a note for the claimant.');
	if (charLength(text) > CLAIM_DECISION_NOTE_MAX_LENGTH) throw new ClaimError('invalid_note', `The note is limited to ${CLAIM_DECISION_NOTE_MAX_LENGTH} characters.`);
	return text;
}

export interface DecideInput {
	claimId: number;
	/** The revision the reviewer was looking at. */
	revision: number;
	/** The reviewer's organization: the one picked for a pooled claim, the owner for a resubmitted one. */
	orgId: number;
	note?: string;
}

/** Pooled claim → the chosen organization, or the owning organization for a resubmitted one. */
async function resolveTake(env: ClaimsEnv, actor: ClaimActor, input: DecideInput, allowed: (c: { canApprove: boolean; canRequestChanges: boolean }) => boolean) {
	const { claim, capabilities } = await loadClaim(env, actor, input.claimId, input.revision);
	if (claim.status !== 'waiting') throw new ClaimError('invalid_state', 'This claim is not waiting for a decision.');
	if (!allowed(capabilities)) throw new ClaimError('forbidden', 'You cannot decide this claim.');
	if (claim.org_id !== null && claim.org_id !== input.orgId) throw new ClaimError('forbidden', 'This claim belongs to another organization.');
	const membershipId = await reviewerMembershipId(env, actor.userId, input.orgId);
	if (membershipId === null) throw new ClaimError('forbidden', 'You cannot approve in that organization.');
	return { claim, membershipId };
}

const TAKE_GUARD = `WHERE id = ?3 AND status = 'waiting' AND revision = ?4 AND (org_id IS NULL OR org_id = ?5) AND claimant_user_id <> ?6 AND ${CANDIDATE_IN_ORG('?5', '?7', '?6')}`;

const PURPOSE_NAME_MAX = 300;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

/** `Reimburse: <description>`, made unique per organization by a `#<claim id>` suffix when it already exists. */
async function purposeNameFor(env: ClaimsEnv, orgId: number, claim: ClaimRow): Promise<string> {
	const base = clip(`Reimburse: ${oneLine(claim.description)}`, PURPOSE_NAME_MAX);
	const taken = await qOne(env.db, "SELECT 1 AS ok FROM purposes WHERE org_id = ?1 AND kind = 'expense' AND lower(name) = lower(?2)", [orgId, base]);
	return taken === null ? base : `${clip(base, PURPOSE_NAME_MAX - ` #${claim.id}`.length)} #${claim.id}`;
}

const purposeNotesFor = (claim: ClaimRow, claimantName: string): string =>
	[
		claim.description,
		claim.event_note === '' ? null : `Buat acara: ${claim.event_note}`,
		`Dari ${claimantName} (reimburse #${claim.id}).`
	]
		.filter((part): part is string => part !== null)
		.join('\n\n');

export interface ApproveInput extends DecideInput {
	/** "Sudah ditransfer": attach transfer proof in the same step, which also marks the claim paid. */
	transferProof?: ClaimUpload;
}

/**
 * Approves a claim into `orgId` and creates its expense purpose there: the approver is the
 * responsible member, the current receipt is attached as evidence (same R2 object), and the
 * claimant's profile payout details are snapshotted onto the claim. One batch, one token.
 * With `transferProof` the claim is also marked paid (and only a `claim_paid` row is queued).
 */
export async function approveClaim(env: ClaimsEnv, actor: ClaimActor, input: ApproveInput): Promise<{ purposeId: number }> {
	const now = clockOf(env);
	const note = requireNote(input.note, false);
	const { claim, membershipId } = await resolveTake(env, actor, input, (c) => c.canApprove);
	const claimant = await qOne<UserPayoutRow & { name: string }>(
		env.db,
		'SELECT name, payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at FROM users WHERE id = ?1',
		[claim.claimant_user_id]
	);
	const payout = claimant ? profilePayout(claimant) : null;
	if (!claimant || payout === null) throw new ClaimError('payout_details_missing', 'The claimant has no payout details saved.');
	const receipt = await qOne<{ id: number }>(env.db, "SELECT id FROM claim_files WHERE claim_id = ?1 AND kind = 'receipt' AND superseded = 0", [claim.id]);
	if (!receipt) throw new ClaimError('receipt_required', 'The claim has no receipt.');
	const proof = input.transferProof ? validateClaimUpload(input.transferProof) : null;
	const storedProof = proof ? await storeClaimFile(env.documents, claim.id, proof) : null;
	const name = await purposeNameFor(env, input.orgId, claim);
	const fromPool = claim.org_id === null;
	const token = randomHex(24);
	const statements: D1PreparedStatement[] = [
		env.db
			.prepare(
				`UPDATE claims SET status='approved',org_id=?5,taken_by_membership_id=COALESCE(taken_by_membership_id,?7),taken_at=COALESCE(taken_at,?1),
				 decided_by_membership_id=?7,decided_by_user_id=?6,decided_at=?1,decision_note=?8,
				 payout_bank_name=?9,payout_account_number=?10,payout_account_holder=?11,
				 expires_at=NULL,reminded_at=NULL,revision=revision+1,mutation_token=?2,updated_at=?1 ${TAKE_GUARD}`
			)
			.bind(now, token, claim.id, input.revision, input.orgId, actor.userId, membershipId, note, payout.bankName, payout.accountNumber, payout.accountHolder),
		env.db
			.prepare(
				`INSERT INTO purposes(org_id,name,kind,notes,created_by_membership_id,claim_id,created_at,updated_at)
				 SELECT ?1,?2,'expense',?3,?4,c.id,?5,?5 FROM claims c WHERE c.mutation_token = ?6`
			)
			.bind(input.orgId, name, purposeNotesFor(claim, claimant.name), membershipId, now, token),
		env.db.prepare('UPDATE claims SET purpose_id = (SELECT p.id FROM purposes p WHERE p.claim_id = claims.id) WHERE mutation_token = ?1').bind(token),
		env.db
			.prepare('INSERT INTO purpose_responsibles(purpose_id,membership_id,since) SELECT p.id,?1,?2 FROM purposes p JOIN claims c ON c.id = p.claim_id WHERE c.mutation_token = ?3')
			.bind(membershipId, now, token),
		env.db
			.prepare('INSERT INTO purpose_responsible_history(purpose_id,membership_id,since) SELECT p.id,?1,?2 FROM purposes p JOIN claims c ON c.id = p.claim_id WHERE c.mutation_token = ?3')
			.bind(membershipId, now, token),
		env.db
			.prepare(
				`INSERT INTO documents(org_id,purpose_id,kind,r2_key,filename,content_type,size_bytes,note,uploaded_by_membership_id,created_at)
				 SELECT ?1,p.id,'evidence',f.r2_key,f.filename,f.content_type,f.size_bytes,?2,?3,?4
				 FROM claims c JOIN purposes p ON p.claim_id = c.id JOIN claim_files f ON f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0
				 WHERE c.mutation_token = ?5 ORDER BY f.id DESC LIMIT 1`
			)
			.bind(input.orgId, `Reimbursement claim #${claim.id}`, membershipId, now, token),
		env.db
			.prepare(
				`INSERT INTO purpose_audit(org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at)
				 SELECT ?1,p.id,?2,'created_from_claim',NULL,'pending',json_object('claimId', c.id),?3 FROM purposes p JOIN claims c ON c.id = p.claim_id WHERE c.mutation_token = ?4`
			)
			.bind(input.orgId, membershipId, now, token)
	];
	if (fromPool) statements.push(eventStatement(env.db, token, actor, now, { action: 'taken', previousStatus: 'waiting', newStatus: 'waiting', orgId: input.orgId, details: { orgId: input.orgId } }));
	statements.push(
		eventStatement(env.db, token, actor, now, { action: 'approved', previousStatus: 'waiting', newStatus: 'approved', orgId: input.orgId, withPurpose: true })
	);
	if (storedProof) {
		statements.push(
			env.db
				.prepare("UPDATE claims SET status='paid',paid_at=?1,paid_by_membership_id=?2 WHERE mutation_token = ?3 AND status = 'approved'")
				.bind(now, membershipId, token),
			claimFileStatement(env.db, token, 'transfer_proof', storedProof, actor.userId, now),
			eventStatement(env.db, token, actor, now, { action: 'paid', previousStatus: 'approved', newStatus: 'paid', orgId: input.orgId, details: { withApproval: true } })
		);
	}
	statements.push(
		auditStatement(env.db, token, actor, now, input.orgId, 'claim.approve'),
		outboxStatement(env.db, token, now, storedProof ? 'claim_paid' : 'claim_decided', claim.claimant_user_id, input.orgId)
	);
	const won = await commitClaimBatch(env.db, statements, token);
	if (won === null) throw lost();
	const purpose = await qOne<{ id: number }>(env.db, 'SELECT id FROM purposes WHERE claim_id = ?1', [claim.id]);
	return { purposeId: purpose!.id };
}

/**
 * Asks the claimant to revise. From the pool this moves the claim into `orgId`; either way the
 * claimant now has 30 days (reminded on day 23) before it expires. A note is required.
 */
export async function requestClaimChanges(env: ClaimsEnv, actor: ClaimActor, input: DecideInput): Promise<void> {
	const now = clockOf(env);
	const note = requireNote(input.note, true);
	const { claim, membershipId } = await resolveTake(env, actor, input, (c) => c.canRequestChanges);
	const token = randomHex(24);
	const fromPool = claim.org_id === null;
	const statements: D1PreparedStatement[] = [
		env.db
			.prepare(
				`UPDATE claims SET status='changes_requested',org_id=?5,taken_by_membership_id=COALESCE(taken_by_membership_id,?7),taken_at=COALESCE(taken_at,?1),
				 decided_by_membership_id=?7,decided_by_user_id=?6,decided_at=?1,decision_note=?8,
				 changes_requested_at=?1,expires_at=?9,reminded_at=NULL,revision=revision+1,mutation_token=?2,updated_at=?1 ${TAKE_GUARD}`
			)
			.bind(now, token, claim.id, input.revision, input.orgId, actor.userId, membershipId, note, changesExpiresAtMs(now))
	];
	if (fromPool) statements.push(eventStatement(env.db, token, actor, now, { action: 'taken', previousStatus: 'waiting', newStatus: 'waiting', orgId: input.orgId, details: { orgId: input.orgId } }));
	statements.push(
		eventStatement(env.db, token, actor, now, { action: 'changes_requested', previousStatus: 'waiting', newStatus: 'changes_requested', orgId: input.orgId }),
		auditStatement(env.db, token, actor, now, input.orgId, 'claim.request_changes'),
		outboxStatement(env.db, token, now, 'claim_decided', claim.claimant_user_id, input.orgId)
	);
	if ((await commitClaimBatch(env.db, statements, token)) === null) throw lost();
}

export interface DeclineInput {
	claimId: number;
	revision: number;
	/** The reason, shown to the claimant. Required. */
	note: string;
	/** Required for an owned claim (its organization); ignored in the pool, where no organization acts. */
	orgId?: number;
}

/**
 * Closes the claim ("Ditolak") with a reason. In the pool any pool reviewer may (it closes for
 * everyone); once owned, an approver of the owning organization may, while it is waiting or has
 * changes requested. Never the claimant.
 */
export async function declineClaim(env: ClaimsEnv, actor: ClaimActor, input: DeclineInput): Promise<void> {
	const now = clockOf(env);
	const note = requireNote(input.note, true);
	const { claim, capabilities } = await loadClaim(env, actor, input.claimId, input.revision);
	if (!capabilities.canDecline) throw new ClaimError(claim.status === 'waiting' || claim.status === 'changes_requested' ? 'forbidden' : 'invalid_state', 'You cannot decline this claim.');
	let membershipId: number | null = null;
	if (claim.org_id !== null) {
		if (input.orgId !== undefined && input.orgId !== claim.org_id) throw new ClaimError('forbidden', 'This claim belongs to another organization.');
		membershipId = await reviewerMembershipId(env, actor.userId, claim.org_id);
		if (membershipId === null) throw new ClaimError('forbidden', 'You cannot decline in this organization.');
	}
	const token = randomHex(24);
	const won = await commitClaimBatch(
		env.db,
		[
			env.db
				.prepare(
					`UPDATE claims SET status='declined',decided_by_membership_id=?7,decided_by_user_id=?6,decided_at=?1,decision_note=?8,closed_at=?1,expires_at=NULL,reminded_at=NULL,
					 revision=revision+1,mutation_token=?2,updated_at=?1
					 WHERE id = ?3 AND revision = ?4 AND claimant_user_id <> ?6 AND (
					   (org_id IS NULL AND ?5 IS NULL AND status = 'waiting' AND ${CANDIDATE_ANYWHERE('?6')})
					   OR (org_id IS NOT NULL AND org_id = ?5 AND status IN ('waiting','changes_requested') AND ${CANDIDATE_IN_ORG('?5', '?7', '?6')}))`
				)
				.bind(now, token, claim.id, input.revision, claim.org_id, actor.userId, membershipId, note),
			eventStatement(env.db, token, actor, now, { action: 'declined', previousStatus: claim.status, newStatus: 'declined', orgId: claim.org_id, details: { stage: claim.org_id === null ? 'pool' : 'organization' } }),
			auditStatement(env.db, token, actor, now, claim.org_id, 'claim.decline'),
			outboxStatement(env.db, token, now, 'claim_decided', claim.claimant_user_id, claim.org_id)
		],
		token
	);
	if (won === null) throw lost();
}

export interface RejectInput {
	claimId: number;
	revision: number;
	note: string;
}

/**
 * The owning organization withdraws its approval while nothing is allocated to the claim's
 * purpose: the claim becomes 'declined', the purpose stays (suppressed, with the reason) so ledger
 * history remains explainable. With an allocation the answer is "remove the allocation first".
 */
export async function rejectApprovedClaim(env: ClaimsEnv, actor: ClaimActor, input: RejectInput): Promise<void> {
	const now = clockOf(env);
	const note = requireNote(input.note, true);
	const { claim, capabilities } = await loadClaim(env, actor, input.claimId, input.revision);
	if (claim.status !== 'approved') throw new ClaimError('invalid_state', 'Only an approved claim can be rejected.');
	if (!capabilities.canReject || claim.org_id === null || claim.purpose_id === null) throw new ClaimError('forbidden', 'You cannot reject this claim.');
	const membershipId = await reviewerMembershipId(env, actor.userId, claim.org_id);
	if (membershipId === null) throw new ClaimError('forbidden', 'You cannot reject in this organization.');
	const allocated = await qOne(env.db, 'SELECT 1 AS ok FROM allocations WHERE purpose_id = ?1 LIMIT 1', [claim.purpose_id]);
	if (allocated !== null) throw new ClaimError('has_allocation', 'Remove the allocation to this claim\'s purpose first.');
	const token = randomHex(24);
	const orgId = claim.org_id;
	const won = await commitClaimBatch(
		env.db,
		[
			env.db
				.prepare(
					`UPDATE claims SET status='declined',purpose_id=NULL,decided_by_membership_id=?7,decided_by_user_id=?6,decided_at=?1,decision_note=?8,closed_at=?1,
					 revision=revision+1,mutation_token=?2,updated_at=?1
					 WHERE id = ?3 AND status = 'approved' AND revision = ?4 AND org_id = ?5 AND claimant_user_id <> ?6 AND ${CANDIDATE_IN_ORG('?5', '?7', '?6')}
					 AND NOT EXISTS(SELECT 1 FROM allocations a WHERE a.purpose_id = claims.purpose_id)`
				)
				.bind(now, token, claim.id, input.revision, orgId, actor.userId, membershipId, note),
			env.db
				.prepare(
					`UPDATE purposes SET suppressed=1,suppressed_by_membership_id=?1,suppressed_reason=?2,suppressed_at=?3,updated_at=?3,revision=revision+1
					 WHERE claim_id = ?4 AND EXISTS(SELECT 1 FROM claims WHERE id = ?4 AND mutation_token = ?5)`
				)
				.bind(membershipId, note, now, claim.id, token),
			env.db
				.prepare(
					`INSERT INTO purpose_audit(org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at)
					 SELECT ?1,p.id,?2,'suppressed_claim_rejected',p.status,p.status,json_object('claimId', p.claim_id),?3 FROM purposes p
					 WHERE p.claim_id = ?4 AND EXISTS(SELECT 1 FROM claims WHERE id = ?4 AND mutation_token = ?5)`
				)
				.bind(orgId, membershipId, now, claim.id, token),
			eventStatement(env.db, token, actor, now, { action: 'rejected', previousStatus: 'approved', newStatus: 'declined', orgId, details: { purposeId: claim.purpose_id } }),
			auditStatement(env.db, token, actor, now, orgId, 'claim.reject'),
			outboxStatement(env.db, token, now, 'claim_decided', claim.claimant_user_id, orgId)
		],
		token
	);
	if (won === null) throw lost();
}

/**
 * "Rekening berubah": the claimant's profile changed after approval. An approver of the owning
 * organization may re-snapshot the current details while the claim is approved and unpaid;
 * keeping the old snapshot is simply doing nothing.
 */
export async function refreshPayoutSnapshot(env: ClaimsEnv, actor: ClaimActor, input: { claimId: number; revision: number }): Promise<void> {
	const now = clockOf(env);
	const { claim, capabilities } = await loadClaim(env, actor, input.claimId, input.revision);
	if (claim.status !== 'approved') throw new ClaimError('invalid_state', 'Payout details can only be refreshed on an approved, unpaid claim.');
	if (!capabilities.canRefreshPayout || claim.org_id === null) throw new ClaimError('forbidden', 'You cannot change payout details on this claim.');
	const membershipId = await reviewerMembershipId(env, actor.userId, claim.org_id);
	if (membershipId === null) throw new ClaimError('forbidden', 'You cannot change payout details in this organization.');
	const profile = await qOne<UserPayoutRow>(env.db, 'SELECT payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at FROM users WHERE id = ?1', [claim.claimant_user_id]);
	const payout = profile ? profilePayout(profile) : null;
	if (payout === null) throw new ClaimError('payout_details_missing', 'The claimant has no payout details saved.');
	const before = claimPayoutSnapshot(claim);
	const token = randomHex(24);
	const won = await commitClaimBatch(
		env.db,
		[
			env.db
				.prepare(
					`UPDATE claims SET payout_bank_name=?1,payout_account_number=?2,payout_account_holder=?3,revision=revision+1,mutation_token=?4,updated_at=?5
					 WHERE id = ?6 AND status = 'approved' AND revision = ?7 AND org_id = ?8 AND claimant_user_id <> ?9 AND ${CANDIDATE_IN_ORG('?8', '?10', '?9')}`
				)
				.bind(payout.bankName, payout.accountNumber, payout.accountHolder, token, now, claim.id, input.revision, claim.org_id, actor.userId, membershipId),
			eventStatement(env.db, token, actor, now, { action: 'payout_refreshed', previousStatus: 'approved', newStatus: 'approved', orgId: claim.org_id, details: { hadSnapshot: before !== null } }),
			auditStatement(env.db, token, actor, now, claim.org_id, 'claim.payout_refresh')
		],
		token
	);
	if (won === null) throw lost();
}
