// Expiry and the day-23 reminder, for the cron to call (package E wires it into
// `runScheduled()` with its own `scheduled_runs` row, job `claims`). The date math is the pure
// functions in `src/lib/claims.ts` (`claimExpiryDue`, `claimReminderDue`); these statements
// apply the same rules in SQL so a claim is expired or reminded at most once, independent of
// organizations' `notifications_enabled`. Sending is not here: both functions only write
// `claim_events` and `claim_outbox` rows.

import type { D1PreparedStatement } from '#lib/d1.ts';
import { CLAIM_REMINDER_LEAD_DAYS } from '#lib/claims.ts';
import { qAll } from '../db';
import { randomHex } from '../tokens';
import { clockOf, type ClaimsEnv } from './env';
import type { ClaimRow } from './rows';
import { commitClaimBatch, eventStatement, outboxStatement } from './statements';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bounded per run to stay inside Worker limits. */
export const EXPIRY_BATCH_LIMIT = 200;

export interface ExpiryRun {
	/** Claims expired this run. */
	expired: number[];
	/** Claims a day-23 reminder was queued for this run. */
	reminded: number[];
}

/**
 * Expires open claims whose clock ran out: pooled waiting claims 30 days after submission and
 * claims with requested changes 30 days after the request or the claimant's last reply. A
 * resubmitted claim in its organization's queue has no clock. Each expiry is its own guarded batch,
 * so a claimant who answers in the same instant simply wins.
 */
export async function expireDueClaims(env: ClaimsEnv, limit = EXPIRY_BATCH_LIMIT): Promise<number[]> {
	const now = clockOf(env);
	const due = await qAll<ClaimRow>(
		env.db,
		"SELECT * FROM claims WHERE status IN ('waiting','changes_requested') AND expires_at IS NOT NULL AND expires_at <= ?1 ORDER BY expires_at, id LIMIT ?2",
		[now, limit]
	);
	const expired: number[] = [];
	for (const claim of due) {
		const token = randomHex(24);
		const statements: D1PreparedStatement[] = [
			env.db
				.prepare(
					`UPDATE claims SET status='expired',closed_at=?1,expires_at=NULL,reminded_at=NULL,revision=revision+1,mutation_token=?2,updated_at=?1
					 WHERE id = ?3 AND status = ?4 AND revision = ?5 AND expires_at IS NOT NULL AND expires_at <= ?1`
				)
				.bind(now, token, claim.id, claim.status, claim.revision),
			eventStatement(env.db, token, null, now, { action: 'expired', previousStatus: claim.status, newStatus: 'expired', orgId: claim.org_id, details: { stage: claim.org_id === null ? 'pool' : 'organization' } }),
			outboxStatement(env.db, token, now, 'claim_expired', claim.claimant_user_id, claim.org_id)
		];
		if ((await commitClaimBatch(env.db, statements, token)) !== null) expired.push(claim.id);
	}
	return expired;
}

/**
 * Queues the day-23 reminder (7 days before expiry) once per change request: `reminded_at` is
 * set here and cleared again whenever the claimant answers, which restarts the clock.
 */
export async function queueDueReminders(env: ClaimsEnv, limit = EXPIRY_BATCH_LIMIT): Promise<number[]> {
	const now = clockOf(env);
	const due = await qAll<ClaimRow>(
		env.db,
		`SELECT * FROM claims WHERE status = 'changes_requested' AND reminded_at IS NULL AND expires_at IS NOT NULL AND expires_at > ?1 AND expires_at - ?2 <= ?1
		 ORDER BY expires_at, id LIMIT ?3`,
		[now, CLAIM_REMINDER_LEAD_DAYS * DAY_MS, limit]
	);
	const reminded: number[] = [];
	for (const claim of due) {
		const token = randomHex(24);
		const statements: D1PreparedStatement[] = [
			env.db
				.prepare(
					`UPDATE claims SET reminded_at=?1,mutation_token=?2,updated_at=?1
					 WHERE id = ?3 AND status = 'changes_requested' AND reminded_at IS NULL AND expires_at = ?4`
				)
				.bind(now, token, claim.id, claim.expires_at),
			eventStatement(env.db, token, null, now, { action: 'reminded', previousStatus: 'changes_requested', newStatus: 'changes_requested', orgId: claim.org_id }),
			outboxStatement(env.db, token, now, 'claim_reminder', claim.claimant_user_id, claim.org_id)
		];
		if ((await commitClaimBatch(env.db, statements, token)) !== null) reminded.push(claim.id);
	}
	return reminded;
}

/** One cron pass: remind first (a claim that expires this run gets no reminder), then expire. */
export async function runClaimExpiry(env: ClaimsEnv, limit = EXPIRY_BATCH_LIMIT): Promise<ExpiryRun> {
	const reminded = await queueDueReminders(env, limit);
	const expired = await expireDueClaims(env, limit);
	return { expired, reminded };
}
