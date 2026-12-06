import type { D1Database } from '#lib/d1.ts';
import { membersOfOrg, type OrgRow } from './auth';
import { qAll } from './db';
import { blocksScheduled, describeIssues, reportConfig, type ConfigEnv } from './env';
import type { MailEnv } from './invitation_mail';
import { deliverOutbox } from './notification_mail';
import { DIGEST_JOB, recordScheduledRun, type ScheduledRunEntry } from './scheduled_runs';
import { queueDigest } from './settings';

type ScheduledEnv = MailEnv & ConfigEnv & { DB: D1Database; APP_ORIGIN?: string };

const errorText = (cause: unknown): string => (cause instanceof Error ? `${cause.name}: ${cause.message}` : 'unknown error');

/** Daily digest job. Every invocation leaves one scheduled_runs row (ok,
 * skipped with the reason, or error) so a silent no-op is visible in the app. */
export async function runScheduled(env: ScheduledEnv) {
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
				const result = await deliverOutbox(env, env.DB, org.id, origin);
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
