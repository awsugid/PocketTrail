// Expiry math and the cron entry points (work package B; package E wires them into
// runScheduled): a pooled claim expires 30 days after submission; "Perlu revisi" expires 30 days
// after the request or the claimant's last reply, with one reminder on day 23; a resubmitted claim
// in its organization's queue, and every other status, never expires.
import { beforeEach, describe, expect, it } from 'vitest';
import {
	CLAIM_CHANGES_EXPIRY_DAYS,
	CLAIM_POOL_EXPIRY_DAYS,
	CLAIM_REMINDER_DAY,
	CLAIM_REMINDER_LEAD_DAYS,
	changesExpiresAtMs,
	claimExpiryDue,
	claimReminderDue,
	daysUntilClaimExpiry,
	poolExpiresAtMs,
	reminderDueAtMs
} from '../src/lib/claims';
import {
	approveClaim,
	declineClaim,
	expireDueClaims,
	postClaimMessage,
	queueDueReminders,
	requestClaimChanges,
	resubmitClaim,
	runClaimExpiry,
	withdrawClaim
} from '../src/lib/server/claims';
import type { ClaimEventRow, ClaimOutboxRow, ClaimRow } from '../src/lib/server/claims/rows';
import { DAY, T0, claimsWorld, submit, type World } from './helpers/claims_world';

describe('pure expiry math', () => {
	it('uses 30 days for both clocks and a day-23 reminder (7 days before)', () => {
		expect([CLAIM_POOL_EXPIRY_DAYS, CLAIM_CHANGES_EXPIRY_DAYS, CLAIM_REMINDER_DAY, CLAIM_REMINDER_LEAD_DAYS]).toEqual([30, 30, 23, 7]);
		expect(poolExpiresAtMs(T0)).toBe(T0 + 30 * DAY);
		expect(changesExpiresAtMs(T0)).toBe(T0 + 30 * DAY);
		expect(reminderDueAtMs(T0 + 30 * DAY)).toBe(T0 + 23 * DAY);
	});

	it('expires an open claim exactly at its instant, never before', () => {
		const claim = { status: 'waiting' as const, expiresAtMs: T0 + 30 * DAY, remindedAtMs: null };
		expect(claimExpiryDue(claim, T0 + 30 * DAY - 1)).toBe(false);
		expect(claimExpiryDue(claim, T0 + 30 * DAY)).toBe(true);
		expect(claimExpiryDue({ ...claim, status: 'changes_requested' }, T0 + 31 * DAY)).toBe(true);
	});

	it('never expires a claim with no clock or in any other status', () => {
		expect(claimExpiryDue({ status: 'waiting', expiresAtMs: null, remindedAtMs: null }, T0 + 999 * DAY)).toBe(false);
		for (const status of ['approved', 'paid', 'declined', 'expired', 'withdrawn'] as const) {
			expect(claimExpiryDue({ status, expiresAtMs: T0, remindedAtMs: null }, T0 + 999 * DAY), status).toBe(false);
		}
	});

	it('reminds a change request on day 23, once, and not after expiry', () => {
		const claim = { status: 'changes_requested' as const, expiresAtMs: T0 + 30 * DAY, remindedAtMs: null };
		expect(claimReminderDue(claim, T0 + 23 * DAY - 1)).toBe(false);
		expect(claimReminderDue(claim, T0 + 23 * DAY)).toBe(true);
		expect(claimReminderDue(claim, T0 + 29 * DAY)).toBe(true);
		expect(claimReminderDue(claim, T0 + 30 * DAY)).toBe(false); // expired instead
		expect(claimReminderDue({ ...claim, remindedAtMs: T0 + 23 * DAY }, T0 + 25 * DAY)).toBe(false);
		expect(claimReminderDue({ ...claim, status: 'waiting' }, T0 + 25 * DAY)).toBe(false); // pooled claims get no reminder
	});

	it('counts whole days remaining', () => {
		expect(daysUntilClaimExpiry({ expiresAtMs: T0 + 30 * DAY }, T0)).toBe(30);
		expect(daysUntilClaimExpiry({ expiresAtMs: T0 + 30 * DAY }, T0 + 1)).toBe(30);
		expect(daysUntilClaimExpiry({ expiresAtMs: T0 + 30 * DAY }, T0 + 29 * DAY + 1)).toBe(1);
		expect(daysUntilClaimExpiry({ expiresAtMs: T0 }, T0 + DAY)).toBe(0);
		expect(daysUntilClaimExpiry({ expiresAtMs: null }, T0)).toBeNull();
	});
});

describe('expiry in the database', () => {
	let w: World;
	beforeEach(() => {
		w = claimsWorld();
	});
	const claim = (id: number) => w.one<ClaimRow>('SELECT * FROM claims WHERE id=?', id);
	const events = (id: number) => w.q<ClaimEventRow>('SELECT * FROM claim_events WHERE claim_id=? ORDER BY id', id);
	const outbox = (id: number, kind: string) => w.q<ClaimOutboxRow>('SELECT * FROM claim_outbox WHERE claim_id=? AND kind=?', id, kind);

	it('expires a pooled claim after 30 days, not on day 29', async () => {
		const id = await submit(w, 'c1');
		w.setNow(T0 + 30 * DAY - 1);
		expect(await expireDueClaims(w.env)).toEqual([]);
		expect(claim(id).status).toBe('waiting');
		w.setNow(T0 + 30 * DAY);
		expect(await expireDueClaims(w.env)).toEqual([id]);
		expect(claim(id)).toMatchObject({ status: 'expired', closed_at: T0 + 30 * DAY, expires_at: null, org_id: null, revision: 2 });
		expect(events(id).at(-1)).toMatchObject({ action: 'expired', previous_status: 'waiting', new_status: 'expired', actor_user_id: null, actor_type: 'human' });
		expect(JSON.parse(events(id).at(-1)!.details)).toEqual({ stage: 'pool' });
		expect(outbox(id, 'claim_expired')).toMatchObject([{ to_user_id: 'c1', org_id: null }]);
		// Idempotent: a second pass does nothing.
		expect(await expireDueClaims(w.env)).toEqual([]);
		expect(outbox(id, 'claim_expired')).toHaveLength(1);
	});

	it('expires a change request 30 days after the request; reminds once on day 23', async () => {
		const id = await submit(w, 'c1');
		w.setNow(T0 + 2 * DAY);
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		const requestedAt = w.now();
		expect(claim(id).expires_at).toBe(requestedAt + 30 * DAY);

		w.setNow(requestedAt + 23 * DAY - 1);
		expect(await queueDueReminders(w.env)).toEqual([]);
		w.setNow(requestedAt + 23 * DAY);
		expect(await queueDueReminders(w.env)).toEqual([id]);
		expect(claim(id)).toMatchObject({ reminded_at: requestedAt + 23 * DAY, status: 'changes_requested' });
		expect(outbox(id, 'claim_reminder')).toMatchObject([{ to_user_id: 'c1', org_id: 1 }]);
		expect(events(id).at(-1)).toMatchObject({ action: 'reminded', previous_status: 'changes_requested', new_status: 'changes_requested' });
		// Once only.
		w.setNow(requestedAt + 25 * DAY);
		expect(await queueDueReminders(w.env)).toEqual([]);
		expect(outbox(id, 'claim_reminder')).toHaveLength(1);

		w.setNow(requestedAt + 30 * DAY - 1);
		expect(await expireDueClaims(w.env)).toEqual([]);
		w.setNow(requestedAt + 30 * DAY);
		expect(await expireDueClaims(w.env)).toEqual([id]);
		expect(claim(id)).toMatchObject({ status: 'expired', org_id: 1 });
		expect(JSON.parse(events(id).at(-1)!.details)).toEqual({ stage: 'organization' });
		expect(outbox(id, 'claim_expired')).toMatchObject([{ org_id: 1 }]);
	});

	it('a claimant\'s message resets the clock and re-arms the reminder', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		w.advance(24 * DAY);
		await queueDueReminders(w.env);
		expect(claim(id).reminded_at).not.toBeNull();
		w.advance(2 * DAY);
		await postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: 'working on it' });
		expect(claim(id)).toMatchObject({ expires_at: w.now() + 30 * DAY, reminded_at: null });
		// The old expiry date (day 30) passes without effect.
		w.setNow(T0 + 31 * DAY);
		expect(await expireDueClaims(w.env)).toEqual([]);
		expect(claim(id).status).toBe('changes_requested');
		// A second reminder arrives on the new day 23, and the claim expires on the new day 30.
		w.setNow(T0 + 26 * DAY + 23 * DAY);
		expect(await queueDueReminders(w.env)).toEqual([id]);
		expect(outbox(id, 'claim_reminder')).toHaveLength(2);
		w.setNow(T0 + 26 * DAY + 30 * DAY);
		expect(await expireDueClaims(w.env)).toEqual([id]);
	});

	it('an organization member\'s message does not extend the claimant\'s deadline', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		const expiresAt = claim(id).expires_at;
		w.advance(10 * DAY);
		await postClaimMessage(w.env, w.actor('b1'), { claimId: id, body: 'any news?' });
		expect(claim(id).expires_at).toBe(expiresAt);
	});

	it('a resubmitted claim in its organization queue never expires', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2 });
		expect(claim(id).expires_at).toBeNull();
		w.setNow(T0 + 365 * DAY);
		expect(await runClaimExpiry(w.env)).toEqual({ expired: [], reminded: [] });
		expect(claim(id).status).toBe('waiting');
	});

	it('approved, paid, declined, withdrawn and already expired claims never expire or get reminded', async () => {
		const approved = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: approved, revision: 1, orgId: 1 });
		const declined = await submit(w, 'c1');
		await declineClaim(w.env, w.actor('b1'), { claimId: declined, revision: 1, note: 'no' });
		const withdrawn = await submit(w, 'c1');
		await withdrawClaim(w.env, w.actor('c1'), withdrawn);
		w.setNow(T0 + 400 * DAY);
		expect(await runClaimExpiry(w.env)).toEqual({ expired: [], reminded: [] });
		expect([approved, declined, withdrawn].map((id) => claim(id).status)).toEqual(['approved', 'declined', 'withdrawn']);
	});

	it('a claim that crosses both thresholds in one pass is expired without a reminder', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		w.advance(40 * DAY);
		expect(await runClaimExpiry(w.env)).toEqual({ expired: [id], reminded: [] });
		expect(outbox(id, 'claim_reminder')).toHaveLength(0);
	});

	it('processes at most `limit` claims per pass, oldest clock first', async () => {
		const ids = [await submit(w, 'c1'), await submit(w, 'c2'), await submit(w, 'mc')];
		w.setNow(T0 + 40 * DAY);
		expect(await expireDueClaims(w.env, 2)).toEqual([ids[0], ids[1]]);
		expect(await expireDueClaims(w.env, 2)).toEqual([ids[2]]);
	});

	it('a claimant who answers in the instant before the job runs wins the race', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		w.advance(30 * DAY);
		// The job read the claim as due; the claimant resubmits before its UPDATE lands.
		const stale = claim(id);
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: stale.revision });
		const changed = w.sqlite
			.prepare("UPDATE claims SET status='expired' WHERE id=? AND status=? AND revision=? AND expires_at IS NOT NULL AND expires_at <= ?")
			.run(id, stale.status, stale.revision, w.now());
		expect(Number(changed.changes)).toBe(0);
		expect(claim(id).status).toBe('waiting');
	});
});
