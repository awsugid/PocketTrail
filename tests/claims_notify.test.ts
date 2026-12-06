import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAIM_CHANGES_EXPIRY_DAYS, CLAIM_POOL_EXPIRY_DAYS } from '#lib/claims.ts';
import { approveClaim, requestClaimChanges } from '#lib/server/claims/decide.ts';
import { markClaimPaid } from '#lib/server/claims/pay.ts';
import { CLAIM_POOL_DAILY_CAP, deliverClaimOutbox, digestClaimSummary, pendingPoolCountFor, primaryPoolDigestOrgId } from '#lib/server/claims/notify.ts';
import { ignoreClaim } from '#lib/server/claims/pool.ts';
import { submitClaim } from '#lib/server/claims/submit.ts';
import { claimEmailMessage } from '#lib/server/claims/templates.ts';
import { postClaimMessage } from '#lib/server/claims/thread.ts';
import { deliverOutbox } from '#lib/server/notification_mail.ts';
import { saveNotificationPreferences } from '#lib/server/notification_prefs.ts';
import { digestMessage } from '#lib/server/notification_templates.ts';
import { runClaimsScheduled, runScheduled } from '#lib/server/scheduled.ts';
import { CLAIMS_JOB } from '#lib/server/scheduled_runs.ts';
import { queueDigest } from '#lib/server/settings.ts';
import { membersOfOrg, type OrgRow } from '#lib/server/auth.ts';
import { sendSmtp } from '#lib/server/smtp.ts';
import { testDatabase } from './helpers/sqlite';
import { fakeBucket } from './helpers/claims_world';

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }));
vi.mock('#lib/server/smtp.ts', async (original) => {
	const real = await original<typeof import('#lib/server/smtp.ts')>();
	return { ...real, sendSmtp: vi.fn() };
});

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_URL = 'https://pocket.example.test';
const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
const RECEIPT = { bytes: VALID_PNG, filename: 'struk.png' };

const MAIL_ENV = {
	EMAIL_DELIVERY_ENABLED: 'true',
	APP_ORIGIN: BASE_URL,
	SMTP_HOST: 'smtp.example.test',
	SMTP_PORT: '587',
	SMTP_USERNAME: 'sender@example.test',
	SMTP_PASSWORD: 'synthetic-password',
	SMTP_FROM: 'sender@example.test'
};

const sentMessages = () => vi.mocked(sendSmtp).mock.calls.map((call) => call[1]);
const dummyConnect = vi.fn() as unknown as Parameters<typeof deliverClaimOutbox>[3];

beforeEach(() => {
	vi.mocked(sendSmtp).mockReset().mockResolvedValue();
});

function seedClaimUsers(world: ReturnType<typeof testDatabase>) {
	// Alice approves in org 1 and org 2; Bob approves in org 1; Dina is a claimant with no org.
	world.sqlite.exec(`
		INSERT INTO users(id, email, name, payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at, created_at)
		VALUES
			('alice', 'alice@example.test', 'Alice', NULL, NULL, NULL, NULL, 1000),
			('bob', 'bob@example.test', 'Bob', NULL, NULL, NULL, NULL, 1000),
			('claimant-e', 'claimant-secret@private.example', 'Dina Kusuma', 'BCA', '9988776655', 'Dina Kusuma', 1000, 1000);
		INSERT INTO organizations(id, slug, name, notifications_enabled, created_at)
		VALUES
			(1, 'first-org', 'First Community', 1, 1000),
			(2, 'second-org', 'Second Community', 1, 1000);
		INSERT INTO roles(id, org_id, name, permissions)
		VALUES
			(10, 1, 'Admin', '["ViewTransactions","DocumentTransactions","ApproveTransactions","ManageNotifications"]'),
			(20, 2, 'Admin', '["ViewTransactions","DocumentTransactions","ApproveTransactions","ManageNotifications"]');
		INSERT INTO memberships(id, org_id, user_id, role_id, handle, invited, created_at)
		VALUES
			(100, 1, 'alice', 10, 'alice', 0, 1000),
			(101, 1, 'bob', 10, 'bob', 0, 1000),
			(200, 2, 'alice', 20, 'alice', 0, 1000);
	`);
}

describe('claim email templates', () => {
	const claim = { id: 7, status: 'waiting' as const, amountMinor: 150_000_00, purchaseDate: '2026-12-04', description: 'Snack meetup', claimantName: 'Dina Kusuma' };
	const org = { name: 'AWS User Group Indonesia', slug: 'indonesia' };
	const recipient = { email: 'alice@example.test', name: 'Alice' };

	it('renders every claim email kind in Indonesian (default) and English without leaking secrets', () => {
		const cases = [
			{ kind: 'claim_submitted' as const, audience: 'pool_reviewer' as const, org: null, status: 'waiting' as const },
			{ kind: 'claim_submitted' as const, audience: 'org_approver' as const, org, status: 'waiting' as const },
			{ kind: 'claim_decided' as const, audience: 'claimant' as const, org, status: 'approved' as const },
			{ kind: 'claim_decided' as const, audience: 'claimant' as const, org, status: 'changes_requested' as const },
			{ kind: 'claim_decided' as const, audience: 'claimant' as const, org: null, status: 'declined' as const },
			{ kind: 'claim_decided' as const, audience: 'claimant' as const, org, status: 'declined' as const },
			{ kind: 'claim_paid' as const, audience: 'claimant' as const, org, status: 'paid' as const },
			{ kind: 'claim_reminder' as const, audience: 'claimant' as const, org, status: 'changes_requested' as const },
			{ kind: 'claim_expired' as const, audience: 'claimant' as const, org: null, status: 'expired' as const },
			{ kind: 'claim_expired' as const, audience: 'claimant' as const, org, status: 'expired' as const },
			{ kind: 'claim_message' as const, audience: 'claimant' as const, org, status: 'changes_requested' as const },
			{ kind: 'claim_message' as const, audience: 'org_approver' as const, org, status: 'changes_requested' as const }
		];

		for (const item of cases) {
			for (const locale of ['id', 'en'] as const) {
				const mail = claimEmailMessage({
					kind: item.kind,
					audience: item.audience,
					claim: { ...claim, status: item.status },
					org: item.org,
					recipient: { ...recipient, locale },
					baseUrl: BASE_URL
				});
				expect(mail.subject.length).toBeGreaterThan(5);
				expect(mail.html).toContain('Rp 150.000');
				expect(mail.html).toContain('Snack meetup');
				expect(mail.html).toContain(`${BASE_URL}/account#notifications`);
				expect(mail.body).toContain('Rp 150.000');
				// Pool-stage emails never name an organization (ADR 0009).
				if (item.org === null) {
					expect(mail.html).not.toContain(org.name);
					expect(mail.body).not.toContain(org.name);
				} else {
					expect(mail.html).toContain(org.name);
				}
				// Pool reviewer CTA goes to /reimburse/masuk (not a claim id that another org might take).
				if (item.audience === 'pool_reviewer') {
					expect(mail.html).toContain(`${BASE_URL}/reimburse/masuk`);
				} else {
					expect(mail.html).toContain(`${BASE_URL}/reimburse/7`);
				}
			}
		}
	});
});

describe('deliverClaimOutbox', () => {
	it('delivers pool emails, enforces opt-outs and daily cap, and never leaks email/bank details', async () => {
		const world = testDatabase();
		seedClaimUsers(world);
		const bucket = fakeBucket().bucket;
		const now = Date.UTC(2026, 11, 6, 3, 0);
		const env = { db: world.db, documents: bucket, now: () => now };

		// Bob opts out of claim_pool; Alice stays opted in.
		await saveNotificationPreferences(world.db, 'bob', new Set(['claim_updates', 'claim_queue', 'digest', 'mentions', 'assignments']));

		// Submit 3 claims; deliver with dailyCap = 2 so Alice gets 2 and the 3rd hits daily_cap.
		await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 50_000_00, purchaseDate: '2026-12-05', description: 'Claim one', receipt: RECEIPT });
		await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 60_000_00, purchaseDate: '2026-12-05', description: 'Claim two', receipt: RECEIPT });
		await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 70_000_00, purchaseDate: '2026-12-05', description: 'Claim three', receipt: RECEIPT });

		const result = await deliverClaimOutbox(MAIL_ENV, world.db, BASE_URL, dummyConnect, now, 2);

		const sent = sentMessages();
		const aliceMails = sent.filter((m) => m.to === 'alice@example.test');
		const bobMails = sent.filter((m) => m.to === 'bob@example.test');
		expect(aliceMails).toHaveLength(2);
		expect(bobMails).toHaveLength(0);
		expect(result.sent).toBeGreaterThanOrEqual(2);
		expect(result.failed).toBe(0);

		// Privacy: pool email never contains claimant email or bank account number.
		for (const mail of aliceMails) {
			expect(mail.body).not.toContain('claimant-secret@private.example');
			expect(mail.html).not.toContain('claimant-secret@private.example');
			expect(mail.body).not.toContain('9988776655');
			expect(mail.html).not.toContain('9988776655');
		}

		// Check skipped_reason recorded in claim_outbox.
		const aliceCap = world.sqlite.prepare("SELECT skipped_reason FROM claim_outbox WHERE to_user_id = 'alice' AND skipped_reason = 'daily_cap'").all();
		expect(aliceCap).toHaveLength(1);
		const bobOptOut = world.sqlite.prepare("SELECT skipped_reason FROM claim_outbox WHERE to_user_id = 'bob' AND skipped_reason = 'opted_out'").all();
		expect(bobOptOut.length).toBeGreaterThanOrEqual(1);

		// Pool-stage emails are NOT inserted into email_log (org_id is NULL).
		const logs = world.sqlite.prepare('SELECT * FROM email_log').all();
		expect(logs).toHaveLength(0);
		expect(CLAIM_POOL_DAILY_CAP).toBe(20);
	});

	it('records org-stage claim emails in email_log and keeps thread message text out of email', async () => {
		const world = testDatabase();
		seedClaimUsers(world);
		const bucket = fakeBucket().bucket;
		const now = Date.UTC(2026, 11, 6, 3, 0);
		const env = { db: world.db, documents: bucket, now: () => now };

		const { claimId } = await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 120_000_00, purchaseDate: '2026-12-05', description: 'Kopi panitia', receipt: RECEIPT });
		// Approve immediately before pool mail delivers -> pool rows should cancel as stale; claimant gets org-stage approval mail.
		await approveClaim(env, { userId: 'alice' }, { claimId, revision: 1, orgId: 1 });
		await postClaimMessage(env, { userId: 'claimant-e' }, { claimId, body: 'SUPER_SECRET_THREAD_BODY_42' });
		await markClaimPaid(env, { userId: 'alice' }, { claimId, revision: 2, proof: RECEIPT });

		const result = await deliverClaimOutbox(MAIL_ENV, world.db, BASE_URL, dummyConnect, now);
		expect(result.failed).toBe(0);

		const stalePool = world.sqlite.prepare("SELECT * FROM claim_outbox WHERE kind = 'claim_submitted' AND skipped_reason = 'stale'").all();
		expect(stalePool.length).toBeGreaterThanOrEqual(1);

		// Thread message body never leaves PocketTrail in email.
		for (const mail of sentMessages()) {
			expect(mail.body).not.toContain('SUPER_SECRET_THREAD_BODY_42');
			expect(mail.html).not.toContain('SUPER_SECRET_THREAD_BODY_42');
			expect(mail.body).not.toContain('9988776655');
			expect(mail.html).not.toContain('9988776655');
		}

		// Org-stage claim emails ARE logged in email_log under org 1.
		const logs = world.sqlite.prepare('SELECT kind, org_id, status FROM email_log ORDER BY id').all() as Array<{ kind: string; org_id: number; status: string }>;
		expect(logs.map((l) => l.kind)).toEqual(expect.arrayContaining(['claim_decided', 'claim_message', 'claim_paid']));
		expect(logs.every((l) => l.org_id === 1 && l.status === 'sent')).toBe(true);
	});

	it('respects claim_updates and claim_queue opt-outs', async () => {
		const world = testDatabase();
		seedClaimUsers(world);
		const bucket = fakeBucket().bucket;
		const now = Date.UTC(2026, 11, 6, 3, 0);
		const env = { db: world.db, documents: bucket, now: () => now };

		await saveNotificationPreferences(world.db, 'claimant-e', new Set(['claim_pool', 'claim_queue', 'digest', 'mentions', 'assignments']));
		await saveNotificationPreferences(world.db, 'alice', new Set(['claim_pool', 'claim_updates', 'digest', 'mentions', 'assignments']));

		const { claimId } = await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 80_000_00, purchaseDate: '2026-12-05', description: 'Parkir', receipt: RECEIPT });
		await requestClaimChanges(env, { userId: 'alice' }, { claimId, revision: 1, orgId: 1, note: 'Foto buram' });
		await postClaimMessage(env, { userId: 'claimant-e' }, { claimId, body: 'Oke sebentar ya' });

		await deliverClaimOutbox(MAIL_ENV, world.db, BASE_URL, dummyConnect, now);
		const sent = sentMessages();
		expect(sent.filter((m) => m.to === 'claimant-secret@private.example')).toHaveLength(0);
		expect(sent.filter((m) => m.to === 'alice@example.test')).toHaveLength(0);
	});
});

describe('weekly digest claims section and cron expiry', () => {
	it('attaches the pool section to the reviewer lowest-id enabled org only, and puts claims first', async () => {
		const world = testDatabase();
		seedClaimUsers(world);
		const bucket = fakeBucket().bucket;
		const now = Date.UTC(2026, 11, 6, 3, 0);
		const env = { db: world.db, documents: bucket, now: () => now };

		const first = await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 90_000_00, purchaseDate: '2026-12-05', description: 'Spanduk', receipt: RECEIPT });
		const second = await submitClaim(env, { userId: 'claimant-e' }, { amountMinor: 45_000_00, purchaseDate: '2026-12-05', description: 'Parkir', receipt: RECEIPT });
		await ignoreClaim(world.db, 'alice', second.claimId);

		// Alice approves in org 1 and org 2 (both notifications_enabled=1) -> primary org is 1.
		expect(await primaryPoolDigestOrgId(world.db, 'alice')).toBe(1);
		expect(await pendingPoolCountFor(world.db, 'alice')).toBe(1);

		const org1Summary = await digestClaimSummary(world.db, 1, 'alice');
		const org2Summary = await digestClaimSummary(world.db, 2, 'alice');
		expect(org1Summary.poolCount).toBe(1);
		expect(org2Summary.poolCount).toBe(0);

		// Queue digest for org 2: Alice has no owed txns and poolCount=0 on org 2 -> not queued there.
		const org2 = world.sqlite.prepare('SELECT * FROM organizations WHERE id = 2').get() as unknown as OrgRow;
		expect(await queueDigest(world.db, org2, await membersOfOrg(world.db, 2))).toBe(0);

		// If org 1 disables notifications, org 2 becomes Alice's primary pool-digest org and queues a claims-only digest.
		world.sqlite.exec('UPDATE organizations SET notifications_enabled = 0 WHERE id = 1');
		expect(await primaryPoolDigestOrgId(world.db, 'alice')).toBe(2);
		expect(await queueDigest(world.db, org2, await membersOfOrg(world.db, 2))).toBe(1);

		const delivered = await deliverOutbox(MAIL_ENV, world.db, 2, BASE_URL, dummyConnect);
		expect(delivered.sent).toBe(1);
		const sent = sentMessages();
		expect(sent[0]!.to).toBe('alice@example.test');
		expect(sent[0]!.html).toContain('/reimburse/masuk');

		// Pool section comes before transaction summary when both exist.
		const combined = digestMessage(
			{ name: 'Second Community', slug: 'second-org' },
			{ email: 'alice@example.test', name: 'Alice', invited: false, locale: 'id' },
			[
				{ txnId: 1, date: '2026-12-01', counterparty: 'Toko A', amountMinor: -100_000_00, reason: 'needs_evidence' },
				{ txnId: 2, date: '2026-12-02', counterparty: 'Toko B', amountMinor: -100_000_00, reason: 'needs_evidence' },
				{ txnId: 3, date: '2026-12-03', counterparty: 'Toko C', amountMinor: -100_000_00, reason: 'needs_evidence' }
			],
			BASE_URL,
			{ poolCount: 2, orgClaims: [{ id: first.claimId, amountMinor: 90_000_00, purchaseDate: '2026-12-05', description: 'Spanduk', claimantName: 'Dina Kusuma' }] }
		);
		expect(combined.html!.indexOf('Reimburse yang nunggu dicek')).toBeGreaterThan(-1);
		expect(combined.html!.indexOf('Reimburse yang nunggu dicek')).toBeLessThan(combined.html!.indexOf('Total pengeluaran'));
	});

	it('expires pooled and changes-requested claims and sends day-23 reminders in cron even when org notifications are off', async () => {
		vi.spyOn(console, 'info').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const world = testDatabase();
		seedClaimUsers(world);
		// Turn OFF notifications on every org: claims expiry must still run!
		world.sqlite.exec('UPDATE organizations SET notifications_enabled = 0');
		const bucket = fakeBucket().bucket;
		const day0 = Date.UTC(2026, 10, 1, 1, 0);
		const env0 = { db: world.db, documents: bucket, now: () => day0 };

		const pooled = await submitClaim(env0, { userId: 'claimant-e' }, { amountMinor: 50_000_00, purchaseDate: '2026-10-31', description: 'Old pooled', receipt: RECEIPT });
		const revision = await submitClaim(env0, { userId: 'claimant-e' }, { amountMinor: 60_000_00, purchaseDate: '2026-10-31', description: 'Needs fix', receipt: RECEIPT });
		await requestClaimChanges(env0, { userId: 'alice' }, { claimId: revision.claimId, revision: 1, orgId: 1, note: 'Struk kurang jelas' });
		// Clear initial outbox so we only observe cron-generated mail.
		world.sqlite.exec('UPDATE claim_outbox SET cancelled_at = 1 WHERE sent_at IS NULL');

		// Day 23: revision claim gets its reminder; pooled claim is still waiting.
		await runClaimsScheduled({ ...MAIL_ENV, DB: world.db }, { now: day0 + 23 * DAY_MS, connect: dummyConnect });
		const sentDay23 = sentMessages();
		expect(sentDay23).toHaveLength(1);
		expect(sentDay23[0]!.to).toBe('claimant-secret@private.example');

		// Day 30: both claims expire and claimant receives expiry emails, even via full runScheduled with notifications disabled on orgs.
		vi.mocked(sendSmtp).mockClear();
		await runScheduled({ ...MAIL_ENV, DB: world.db }, { now: day0 + Math.max(CLAIM_POOL_EXPIRY_DAYS, CLAIM_CHANGES_EXPIRY_DAYS) * DAY_MS, connect: dummyConnect });
		const statuses = world.sqlite.prepare('SELECT id, status FROM claims WHERE id IN (?, ?) ORDER BY id').all(pooled.claimId, revision.claimId) as Array<{ id: number; status: string }>;
		expect(statuses).toEqual([
			{ id: pooled.claimId, status: 'expired' },
			{ id: revision.claimId, status: 'expired' }
		]);
		expect(sentMessages()).toHaveLength(2);

		const claimRuns = world.sqlite.prepare('SELECT job, status, queued, sent, failed FROM scheduled_runs WHERE job = ? ORDER BY id').all(CLAIMS_JOB) as Array<Record<string, unknown>>;
		expect(claimRuns).toEqual([
			{ job: CLAIMS_JOB, status: 'ok', queued: 1, sent: 1, failed: 0 },
			{ job: CLAIMS_JOB, status: 'ok', queued: 2, sent: 2, failed: 0 }
		]);
	});
});
