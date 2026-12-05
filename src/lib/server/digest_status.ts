// Read model for the "Scheduled digest" block on Settings → Notifications.

import type { D1Database } from '#lib/d1.ts';
import { fmtMoment } from '#lib/fmt.ts';
import { checkConfig, describeIssues, type ConfigEnv } from './env';
import { DIGEST_CRON, DIGEST_JOB, dailySlots, isOverdue, latestScheduledRun, type ScheduledStatus } from './scheduled_runs';

export interface DigestStatus {
	/** Live config check of this deployment; empty when everything is set. */
	configProblems: string[];
	configSummary: string | null;
	lastRun: {
		startedLabel: string;
		status: ScheduledStatus;
		reason: string | null;
		orgs: number;
		queued: number;
		sent: number;
		failed: number;
	} | null;
	/** The latest cron slot passed with no run recorded since. */
	overdue: boolean;
	nextRunLabel: string | null;
}

export async function digestStatus(db: D1Database, env: ConfigEnv, now = Date.now()): Promise<DigestStatus> {
	const issues = checkConfig(env);
	const run = await latestScheduledRun(db, DIGEST_JOB);
	const slots = dailySlots(DIGEST_CRON, now);
	return {
		configProblems: issues.map((issue) => issue.message),
		configSummary: issues.length > 0 ? describeIssues(issues) : null,
		lastRun: run && {
			startedLabel: fmtMoment(run.started_at),
			status: run.status,
			reason: run.reason,
			orgs: run.orgs,
			queued: run.queued,
			sent: run.sent,
			failed: run.failed
		},
		overdue: Boolean(run && slots && isOverdue(run.started_at, slots.previous, now)),
		nextRunLabel: slots ? fmtMoment(slots.next) : null
	};
}
