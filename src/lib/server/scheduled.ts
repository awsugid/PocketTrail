import type { D1Database } from '#lib/d1.ts';
import { membersOfOrg, type OrgRow } from './auth';
import { runClaimExpiry } from './claims/expiry';
import { deliverClaimOutbox } from './claims/notify';
import { qAll } from './db';
import { blocksScheduled, describeIssues, reportConfig, type ConfigEnv } from './env';
import { usableBaseUrl, type MailEnv } from './invitation_mail';
import { deliverOutbox } from './notification_mail';
import { CLAIMS_JOB, DIGEST_JOB, recordScheduledRun, type ScheduledRunEntry } from './scheduled_runs';
import { queueDigest } from './settings';
import type { SmtpConnect } from './smtp';

type ScheduledEnv = MailEnv & ConfigEnv & { DB: D1Database; APP_ORIGIN?: string };

const errorText = (cause: unknown): string => (cause instanceof Error ? `${cause.name}: ${cause.message}` : 'unknown error');

async function runDigestScheduled(env: ScheduledEnv, connect?: SmtpConnect): Promise<void> {
	const entry: ScheduledRunEntry = {
		job: DIGEST_JOB, started_at: Date.now(), finished_at: 0, status: 'ok', reason: null,
		orgs: 0, queued: 0, sent: 0, failed: 0
	};
	const finish = async () => {
		entry.finished_at = Date.now();
		await recordScheduledRun(env.DB, entry);
	};

	// Without a valid origin or delivery flag, queuing digests would postpone
	// the weekly cadence without sending anything: skip and say why.
	const blocking = reportConfig(env, 'scheduled').filter(blocksScheduled);
	if (blocking.length > 0) {
		entry.status = 'skipped';
		entry.reason = describeIssues(blocking);
		await finish();
		return;
	}
	const origin = env.APP_ORIGIN as string;

	try {
		const orgs = await qAll<OrgRow>(env.DB, 'SELECT * FROM organizations WHERE notifications_enabled = 1');
		entry.orgs = orgs.length;
		let orgErrors = 0;
		let firstError: string | null = null;
		const orgFailure = (step: string, cause: unknown) => {
			orgErrors++;
			firstError ??= `${step}: ${errorText(cause)}`;
		};
		for (const org of orgs) {
			try {
				entry.queued += await queueDigest(env.DB, org, await membersOfOrg(env.DB, org.id));
			} catch (cause) {
				orgFailure('queue digest', cause);
			}
			try {
				const result = connect
					? await deliverOutbox(env, env.DB, org.id, origin, connect)
					: await deliverOutbox(env, env.DB, org.id, origin);
				entry.sent += result.sent;
				entry.failed += result.failed;
			} catch (cause) {
				orgFailure('deliver', cause);
			}
		}
		if (orgErrors > 0) {
			entry.status = 'error';
			entry.reason = `${orgErrors} organization step(s) failed; first: ${firstError}`;
		} else if (entry.failed > 0) {
			entry.status = 'error';
			entry.reason = `${entry.failed} email(s) failed to send; see Email history.`;
		}
		console.info('Scheduled email summary', { orgs: entry.orgs, queued: entry.queued, sent: entry.sent, failed: entry.failed, orgErrors });
	} catch (cause) {
		entry.status = 'error';
		entry.reason = errorText(cause);
		console.error('Scheduled email run failed.', entry.reason);
		await finish();
		throw cause;
	}
	await finish();
}

/**
 * Reimbursement claims cron step (plan §3.8): runs independently of every
 * organization's `notifications_enabled` flag and of `EMAIL_DELIVERY_ENABLED`
 * (expiry and day-23 reminders always run; email delivery runs when enabled
 * and APP_ORIGIN is usable). Leaves its own `scheduled_runs` row (`job = 'claims'`).
 */
export async function runClaimsScheduled(env: ScheduledEnv, options: { now?: number; connect?: SmtpConnect } = {}): Promise<void> {
	const started = options.now ?? Date.now();
	const entry: ScheduledRunEntry = {
		job: CLAIMS_JOB, started_at: started, finished_at: 0, status: 'ok', reason: null,
		orgs: 0, queued: 0, sent: 0, failed: 0
	};
	const finish = async () => {
		entry.finished_at = options.now ?? Date.now();
		await recordScheduledRun(env.DB, entry);
	};
	try {
		const expiry = await runClaimExpiry({ db: env.DB, documents: null, now: options.now !== undefined ? () => options.now! : undefined });
		entry.queued = expiry.expired.length + expiry.reminded.length;
		const origin = env.APP_ORIGIN ?? '';
		if (env.EMAIL_DELIVERY_ENABLED === 'true' && usableBaseUrl(origin)) {
			const mail = await deliverClaimOutbox(env, env.DB, origin, options.connect, options.now);
			entry.sent = mail.sent;
			entry.failed = mail.failed;
			if (mail.failed > 0) {
				entry.status = 'error';
				entry.reason = `${mail.failed} claim email(s) failed to send.`;
			}
		}
		console.info('Scheduled claims summary', { expired: expiry.expired.length, reminded: expiry.reminded.length, sent: entry.sent, failed: entry.failed });
	} catch (cause) {
		entry.status = 'error';
		entry.reason = errorText(cause);
		console.error('Scheduled claims run failed.', entry.reason);
		await finish();
		throw cause;
	}
	await finish();
}

/** Daily cron entry point: runs the digest step and the claims expiry/mail step,
 * each with its own `scheduled_runs` row so failures stay isolated and visible. */
export async function runScheduled(env: ScheduledEnv, options: { now?: number; connect?: SmtpConnect } = {}) {
	let digestError: unknown = null;
	try {
		await runDigestScheduled(env, options.connect);
	} catch (cause) {
		digestError = cause;
	}
	await runClaimsScheduled(env, options);
	if (digestError !== null) throw digestError;
}
