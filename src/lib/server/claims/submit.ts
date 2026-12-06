// Submit, resubmit and withdraw (plan §3.2–3.5). A claim is born in the pool
// (no organization), behind the 10-open-claims cap enforced inside the INSERT.
// Turnstile and the same-origin/CSRF checks belong to the route, not here.

import type { D1PreparedStatement } from '#lib/d1.ts';
import {
	CLAIM_DESCRIPTION_MAX_LENGTH,
	CLAIM_EVENT_NOTE_MAX_LENGTH,
	MAX_OPEN_CLAIMS,
	OPEN_CLAIM_STATUSES,
	poolExpiresAtMs
} from '#lib/claims.ts';
import { MAX_SAFE_MINOR } from '#lib/fmt.ts';
import { qOne } from '../db';
import { randomHex } from '../tokens';
import { orgApproverUserIds, poolReviewerUserIds } from './access';
import { duplicateFlags, type DuplicateFlags } from './dupes';
import { clockOf, type ClaimActor, type ClaimsEnv } from './env';
import { ClaimError } from './errors';
import { storeClaimFile, validateClaimUpload, type ClaimUpload } from './files';
import { profilePayout } from './records';
import type { ClaimRow, UserPayoutRow } from './rows';
import { auditStatement, claimFileStatement, commitClaimBatch, eventStatement, outboxStatements } from './statements';

const DAY_MS = 24 * 60 * 60 * 1000;

const charLength = (text: string): number => Array.from(text).length;

/** The editable fields of a claim, as a form or MCP call supplies them. */
export interface ClaimFields {
	/** Integer minor units (100 minor = Rp 1). */
	amountMinor: number;
	/** YYYY-MM-DD, Asia/Jakarta. */
	purchaseDate: string;
	description: string;
	/** "Buat acara apa?"; optional. */
	eventNote?: string;
}

export interface CleanClaimFields {
	amountMinor: number;
	purchaseDate: string;
	description: string;
	eventNote: string;
}

const isRealDate = (text: string): boolean => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
	const parsed = new Date(`${text}T00:00:00.000Z`);
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
};

/**
 * Trims text and checks amount, date and lengths; throws `ClaimError`. A purchase
 * date later than tomorrow (UTC) is refused: it covers Asia/Jakarta being ahead of UTC.
 */
export function cleanClaimFields(fields: ClaimFields, nowMs: number): CleanClaimFields {
	const { amountMinor } = fields;
	if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > MAX_SAFE_MINOR) {
		throw new ClaimError('invalid_amount', 'The amount must be a positive whole number of minor units.');
	}
	if (!isRealDate(fields.purchaseDate) || fields.purchaseDate > new Date(nowMs + DAY_MS).toISOString().slice(0, 10)) {
		throw new ClaimError('invalid_date', 'Enter the purchase date as YYYY-MM-DD, not in the future.');
	}
	const description = fields.description.trim();
	if (description === '' || charLength(description) > CLAIM_DESCRIPTION_MAX_LENGTH) {
		throw new ClaimError('invalid_description', `Describe the purchase in 1 to ${CLAIM_DESCRIPTION_MAX_LENGTH} characters.`);
	}
	const eventNote = (fields.eventNote ?? '').trim();
	if (charLength(eventNote) > CLAIM_EVENT_NOTE_MAX_LENGTH) {
		throw new ClaimError('invalid_note', `The note is limited to ${CLAIM_EVENT_NOTE_MAX_LENGTH} characters.`);
	}
	return { amountMinor, purchaseDate: fields.purchaseDate, description, eventNote };
}

export interface SubmitClaimInput extends ClaimFields {
	receipt: ClaimUpload;
}

export interface SubmitClaimResult {
	claimId: number;
	/** Non-blocking "Mungkin dobel" warning for the claimant to see after submitting. */
	duplicates: DuplicateFlags;
}

const openCount = async (env: ClaimsEnv, userId: string): Promise<number> =>
	(await qOne<{ n: number }>(env.db, "SELECT COUNT(*) AS n FROM claims WHERE claimant_user_id = ?1 AND status IN ('waiting','changes_requested')", [userId]))?.n ?? 0;


/**
 * Creates a claim in the pool. Payout details must already be on the claimant's profile
 * (the form saves them first; MCP uses the profile only). The 10-open-claims cap is a guard
 * inside the INSERT, so two concurrent submissions cannot both take the last slot.
 * Queues one `claim_submitted` outbox row per pool reviewer (the claimant excluded); opt-outs,
 * the daily cap and sending are delivery's job.
 */
export async function submitClaim(env: ClaimsEnv, actor: ClaimActor, input: SubmitClaimInput): Promise<SubmitClaimResult> {
	const now = clockOf(env);
	const fields = cleanClaimFields(input, now);
	const upload = validateClaimUpload(input.receipt);
	const profile = await qOne<UserPayoutRow>(env.db, 'SELECT payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at FROM users WHERE id = ?1', [actor.userId]);
	if (!profile) throw new ClaimError('forbidden', 'Sign in to submit a claim.');
	if (profilePayout(profile) === null) throw new ClaimError('payout_details_missing', 'Save your bank name, account number and account holder first.');
	// Fail fast before storing an object; the INSERT guard below is the authority.
	if ((await openCount(env, actor.userId)) >= MAX_OPEN_CLAIMS) throw new ClaimError('open_claim_cap', `You can have at most ${MAX_OPEN_CLAIMS} open claims.`);
	const stored = await storeClaimFile(env.documents, null, upload);
	const reviewers = await poolReviewerUserIds(env.db, actor.userId);
	const token = randomHex(24);
	const statements: D1PreparedStatement[] = [
		env.db
			.prepare(
				`INSERT INTO claims(claimant_user_id,amount_minor,purchase_date,description,event_note,status,org_id,submitted_at,expires_at,revision,mutation_token,created_at,updated_at)
				 SELECT ?1,?2,?3,?4,?5,'waiting',NULL,?6,?7,1,?8,?6,?6
				 WHERE (SELECT COUNT(*) FROM claims WHERE claimant_user_id = ?1 AND status IN ('waiting','changes_requested')) < ?9`
			)
			.bind(actor.userId, fields.amountMinor, fields.purchaseDate, fields.description, fields.eventNote, now, poolExpiresAtMs(now), token, MAX_OPEN_CLAIMS),
		claimFileStatement(env.db, token, 'receipt', stored, actor.userId, now),
		eventStatement(env.db, token, actor, now, { action: 'submitted', previousStatus: null, newStatus: 'waiting', orgId: null, details: { amountMinor: fields.amountMinor } }),
		auditStatement(env.db, token, actor, now, null, 'claim.submit'),
		...outboxStatements(env.db, token, now, 'claim_submitted', reviewers, null)
	];
	const claimId = await commitClaimBatch(env.db, statements, token);
	if (claimId === null) throw new ClaimError('open_claim_cap', `You can have at most ${MAX_OPEN_CLAIMS} open claims.`);
	return { claimId, duplicates: await duplicateFlags(env.db, claimId) };
}

export interface ResubmitClaimInput {
	claimId: number;
	/** The revision the claimant was looking at. */
	revision: number;
	/** Fields to change; the rest keep their current value. */
	amountMinor?: number;
	purchaseDate?: string;
	description?: string;
	eventNote?: string;
	/** A replacement receipt; the previous one is kept but superseded. */
	receipt?: ClaimUpload;
}

/**
 * The claimant answers a change request: the claim goes back to 'waiting' in the same
 * organization's queue (it has no expiry clock there) and that organization's approvers are
 * queued a `claim_submitted` row. Only the claimant, only from 'changes_requested'.
 */
export async function resubmitClaim(env: ClaimsEnv, actor: ClaimActor, input: ResubmitClaimInput): Promise<SubmitClaimResult> {
	const now = clockOf(env);
	const current = await qOne<ClaimRow>(env.db, 'SELECT * FROM claims WHERE id = ?1 AND claimant_user_id = ?2', [input.claimId, actor.userId]);
	if (!current) throw new ClaimError('not_found', 'Claim not found.');
	if (current.status !== 'changes_requested') throw new ClaimError('invalid_state', 'Only a claim with requested changes can be resubmitted.');
	if (current.revision !== input.revision) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
	const fields = cleanClaimFields(
		{
			amountMinor: input.amountMinor ?? current.amount_minor,
			purchaseDate: input.purchaseDate ?? current.purchase_date,
			description: input.description ?? current.description,
			eventNote: input.eventNote ?? current.event_note
		},
		now
	);
	const upload = input.receipt ? validateClaimUpload(input.receipt) : null;
	const stored = upload ? await storeClaimFile(env.documents, current.id, upload) : null;
	const approvers = current.org_id === null ? [] : await orgApproverUserIds(env.db, current.org_id, actor.userId);
	const token = randomHex(24);
	const statements: D1PreparedStatement[] = [
		env.db
			.prepare(
				`UPDATE claims SET amount_minor=?1,purchase_date=?2,description=?3,event_note=?4,status='waiting',resubmitted_at=?5,expires_at=NULL,reminded_at=NULL,
				 revision=revision+1,mutation_token=?6,updated_at=?5
				 WHERE id=?7 AND claimant_user_id=?8 AND status='changes_requested' AND revision=?9`
			)
			.bind(fields.amountMinor, fields.purchaseDate, fields.description, fields.eventNote, now, token, current.id, actor.userId, input.revision)
	];
	if (stored) {
		statements.push(
			env.db.prepare("UPDATE claim_files SET superseded=1 WHERE claim_id=?1 AND kind='receipt' AND superseded=0 AND EXISTS(SELECT 1 FROM claims WHERE id=?1 AND mutation_token=?2)").bind(current.id, token),
			claimFileStatement(env.db, token, 'receipt', stored, actor.userId, now)
		);
	}
	statements.push(
		eventStatement(env.db, token, actor, now, {
			action: 'resubmitted',
			previousStatus: 'changes_requested',
			newStatus: 'waiting',
			orgId: current.org_id,
			details: { receiptReplaced: stored !== null }
		}),
		auditStatement(env.db, token, actor, now, current.org_id, 'claim.resubmit'),
		...outboxStatements(env.db, token, now, 'claim_submitted', approvers, current.org_id)
	);
	const won = await commitClaimBatch(env.db, statements, token);
	if (won === null) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
	return { claimId: current.id, duplicates: await duplicateFlags(env.db, current.id) };
}

/**
 * The claimant takes the claim back ("Dibatalkan"): only while it is waiting or has changes
 * requested. `revision`, when given, must still match.
 */
export async function withdrawClaim(env: ClaimsEnv, actor: ClaimActor, claimId: number, revision?: number): Promise<void> {
	const now = clockOf(env);
	const current = await qOne<ClaimRow>(env.db, 'SELECT * FROM claims WHERE id = ?1 AND claimant_user_id = ?2', [claimId, actor.userId]);
	if (!current) throw new ClaimError('not_found', 'Claim not found.');
	if (!OPEN_CLAIM_STATUSES.includes(current.status)) throw new ClaimError('invalid_state', 'Only a waiting claim, or one with requested changes, can be withdrawn.');
	if (revision !== undefined && revision !== current.revision) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
	const token = randomHex(24);
	const won = await commitClaimBatch(
		env.db,
		[
			env.db
				.prepare(
					`UPDATE claims SET status='withdrawn',closed_at=?1,expires_at=NULL,reminded_at=NULL,revision=revision+1,mutation_token=?2,updated_at=?1
					 WHERE id=?3 AND claimant_user_id=?4 AND status IN ('waiting','changes_requested') AND revision=?5`
				)
				.bind(now, token, claimId, actor.userId, current.revision),
			eventStatement(env.db, token, actor, now, { action: 'withdrawn', previousStatus: current.status, newStatus: 'withdrawn', orgId: current.org_id }),
			auditStatement(env.db, token, actor, now, current.org_id, 'claim.withdraw')
		],
		token
	);
	if (won === null) throw new ClaimError('conflict', 'The claim changed. Reload and try again.');
}
