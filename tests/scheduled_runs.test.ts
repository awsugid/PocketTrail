import { beforeEach, expect, it, vi } from 'vitest';
import { membersOfOrg } from '#lib/server/auth.ts';
import { digestStatus } from '#lib/server/digest_status.ts';
import { resetConfigReport } from '#lib/server/env.ts';
import { deliverOutbox } from '#lib/server/notification_mail.ts';
import { runScheduled } from '#lib/server/scheduled.ts';
import {
	CLAIMS_JOB, DIGEST_CRON, DIGEST_JOB, RETENTION_MS, dailySlots, isOverdue, latestScheduledRun, recordScheduledRun
} from '#lib/server/scheduled_runs.ts';
import { queueDigest } from '#lib/server/settings.ts';
import { testDatabase } from './helpers/sqlite';

vi.mock('#lib/server/auth.ts', () => ({ membersOfOrg: vi.fn() }));
vi.mock('#lib/server/settings.ts', () => ({ queueDigest: vi.fn() }));
vi.mock('#lib/server/notification_mail.ts', () => ({ deliverOutbox: vi.fn() }));

let world: ReturnType<typeof testDatabase>;
const rows = () => world.sqlite.prepare('SELECT * FROM scheduled_runs ORDER BY id').all() as Array<Record<string, unknown>>;
const jobRows = (job: string) => rows().filter((row) => row.job === job);
const env = (over: Record<string, string | undefined> = {}) =>
	({ DB: world.db, APP_ORIGIN: 'https://pocket.example.test', EMAIL_DELIVERY_ENABLED: 'true', ...over });

beforeEach(() => {
	vi.resetAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'info').mockImplementation(() => {});
	resetConfigReport();
	world = testDatabase();
	world.sqlite.exec("INSERT INTO organizations (id, slug, name, notifications_enabled, created_at) VALUES (1, 'a', 'A', 1, 0), (2, 'b', 'B', 1, 0), (3, 'c', 'C', 0, 0)");
});

it('records an ok run with counts for both digest and claims jobs', async () => {
	vi.mocked(membersOfOrg).mockResolvedValue([]);
	vi.mocked(queueDigest).mockResolvedValue(2);
	vi.mocked(deliverOutbox).mockResolvedValue({ sent: 1, failed: 0, disabled: false });
	await runScheduled(env());
	expect(jobRows(DIGEST_JOB)).toMatchObject([{ job: DIGEST_JOB, status: 'ok', reason: null, orgs: 2, queued: 4, sent: 2, failed: 0 }]);
	expect(jobRows(CLAIMS_JOB)).toMatchObject([{ job: CLAIMS_JOB, status: 'ok', reason: null, orgs: 0, queued: 0, sent: 0, failed: 0 }]);
	const row = jobRows(DIGEST_JOB)[0]!;
	expect(row.finished_at as number).toBeGreaterThanOrEqual(row.started_at as number);
	expect(deliverOutbox).toHaveBeenCalledWith(expect.anything(), world.db, 1, 'https://pocket.example.test');
});

it('records a skipped digest run when APP_ORIGIN is missing or invalid, while claims expiry still runs', async () => {
	await runScheduled(env({ APP_ORIGIN: undefined }));
	await runScheduled(env({ APP_ORIGIN: 'https://pocket.example.test/' }));
	expect(jobRows(DIGEST_JOB)).toMatchObject([
		{ status: 'skipped', reason: 'Configuration problem: APP_ORIGIN missing', orgs: 0 },
		{ status: 'skipped', reason: expect.stringContaining('APP_ORIGIN invalid') }
	]);
	expect(jobRows(CLAIMS_JOB)).toMatchObject([{ status: 'ok' }, { status: 'ok' }]);
	expect(queueDigest).not.toHaveBeenCalled();
	expect(console.error).toHaveBeenCalledWith(expect.stringContaining('CONFIGURATION ERROR (scheduled)'));
});

it('records a skipped digest run when EMAIL_DELIVERY_ENABLED is not set, while claims expiry still runs', async () => {
	await runScheduled(env({ EMAIL_DELIVERY_ENABLED: undefined }));
	expect(jobRows(DIGEST_JOB)).toMatchObject([{ status: 'skipped', reason: expect.stringContaining('EMAIL_DELIVERY_ENABLED missing') }]);
	expect(jobRows(CLAIMS_JOB)).toMatchObject([{ status: 'ok', queued: 0, sent: 0, failed: 0 }]);
});

it('records an error run when an organization step fails, and keeps going', async () => {
	vi.mocked(membersOfOrg).mockResolvedValue([]);
	vi.mocked(queueDigest).mockRejectedValueOnce(new Error('boom')).mockResolvedValue(1);
	vi.mocked(deliverOutbox).mockResolvedValue({ sent: 1, failed: 0, disabled: false });
	await runScheduled(env());
	expect(jobRows(DIGEST_JOB)).toMatchObject([{ status: 'error', orgs: 2, queued: 1, sent: 2, reason: expect.stringContaining('queue digest: Error: boom') }]);
});

it('records an error run when emails fail to send', async () => {
	vi.mocked(membersOfOrg).mockResolvedValue([]);
	vi.mocked(queueDigest).mockResolvedValue(1);
	vi.mocked(deliverOutbox).mockResolvedValue({ sent: 0, failed: 1, disabled: false });
	await runScheduled(env());
	expect(jobRows(DIGEST_JOB)).toMatchObject([{ status: 'error', failed: 2, reason: expect.stringContaining('2 email(s) failed') }]);
});

it('records an error run and rethrows when the job itself throws', async () => {
	world.sqlite.exec('DROP TABLE organizations');
	await expect(runScheduled(env())).rejects.toThrow();
	expect(jobRows(DIGEST_JOB)).toMatchObject([{ status: 'error', reason: expect.stringContaining('organizations') }]);
	expect(jobRows(CLAIMS_JOB)).toMatchObject([{ status: 'error', reason: expect.stringContaining('organizations') }]);
});

it('never fails the run when the record cannot be written', async () => {
	vi.mocked(membersOfOrg).mockResolvedValue([]);
	vi.mocked(queueDigest).mockResolvedValue(0);
	vi.mocked(deliverOutbox).mockResolvedValue({ sent: 0, failed: 0, disabled: false });
	world.sqlite.exec('DROP TABLE scheduled_runs');
	await expect(runScheduled(env())).resolves.toBeUndefined();
	expect(console.error).toHaveBeenCalledWith('Scheduled run record failed.');
});

it('prunes rows older than the retention window on every run', async () => {
	const now = Date.now();
	const base = { job: DIGEST_JOB, finished_at: now, status: 'ok' as const, reason: null, orgs: 0, queued: 0, sent: 0, failed: 0 };
	await recordScheduledRun(world.db, { ...base, started_at: now - RETENTION_MS - 1000 });
	await recordScheduledRun(world.db, { ...base, started_at: now - 1000 });
	expect(rows().map((r) => r.started_at)).toEqual([now - 1000]);
});

it('keeps reasons short and single-line', async () => {
	const base = { job: DIGEST_JOB, started_at: Date.now(), finished_at: Date.now(), status: 'error' as const, orgs: 0, queued: 0, sent: 0, failed: 0 };
	await recordScheduledRun(world.db, { ...base, reason: `a\nb ${'x'.repeat(2000)}` });
	const reason = (await latestScheduledRun(world.db, DIGEST_JOB))?.reason as string;
	expect(reason.length).toBe(500);
	expect(reason).not.toContain('\n');
});

it('computes daily cron slots and overdue state', () => {
	const at = (iso: string) => Date.parse(iso);
	expect(dailySlots(DIGEST_CRON, at('2026-12-05T17:51:00Z'))).toEqual({ previous: at('2026-12-05T01:00:00Z'), next: at('2026-12-06T01:00:00Z') });
	expect(dailySlots(DIGEST_CRON, at('2026-12-06T00:30:00Z'))).toEqual({ previous: at('2026-12-05T01:00:00Z'), next: at('2026-12-06T01:00:00Z') });
	expect(dailySlots(DIGEST_CRON, at('2026-12-06T01:00:00Z'))?.next).toBe(at('2026-12-07T01:00:00Z'));
	expect(dailySlots('*/5 * * * *', 0)).toBeNull();
	const slot = at('2026-12-05T01:00:00Z');
	expect(isOverdue(slot + 5000, slot, slot + 5 * 3600_000)).toBe(false);
	expect(isOverdue(slot - 86_400_000, slot, slot + 30 * 60_000)).toBe(false); // inside grace
	expect(isOverdue(slot - 86_400_000, slot, slot + 3 * 3600_000)).toBe(true);
});

it('builds the settings status: config problems, last run, next run', async () => {
	const ok = { ...env(), SECRET_SESSION_KEY: 'k'.repeat(32), GOOGLE_CLIENT_ID: 'g', SMTP_HOST: 'h', SMTP_PORT: '587', SMTP_USERNAME: 'u', SMTP_PASSWORD: 'p', SMTP_FROM: 'f@x.test', TURNSTILE_SITE_KEY: '0x4AAsite', TURNSTILE_SECRET_KEY: '0x4AAsecret' };
	const now = Date.parse('2026-12-05T17:51:00Z');
	expect(await digestStatus(world.db, ok, now)).toMatchObject({ configProblems: [], lastRun: null, overdue: false, nextRunLabel: '6 Dec 2026, 08:00' });

	await recordScheduledRun(world.db, { job: DIGEST_JOB, started_at: Date.parse('2026-12-03T01:00:01Z'), finished_at: 0, status: 'skipped', reason: 'Configuration problem: APP_ORIGIN missing', orgs: 0, queued: 0, sent: 0, failed: 0 });
	const status = await digestStatus(world.db, { ...ok, APP_ORIGIN: undefined }, now);
	expect(status.configProblems).toEqual(['APP_ORIGIN missing']);
	expect(status.configSummary).toBe('Configuration problem: APP_ORIGIN missing');
	expect(status.lastRun).toMatchObject({ status: 'skipped', startedLabel: '3 Dec 2026, 08:00', reason: 'Configuration problem: APP_ORIGIN missing' });
	expect(status.overdue).toBe(true);
});
