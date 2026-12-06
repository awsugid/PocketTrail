// Read model for the "Scheduled digest" block on Settings → Notifications.

import type { D1Database } from '#lib/d1.ts';
import { fmtMoment } from '#lib/fmt.ts';
import { checkConfig, describeIssues, type ConfigEnv } from './env';
import { CLAIMS_JOB, DIGEST_CRON, DIGEST_JOB, dailySlots, isOverdue, latestScheduledRun, type ScheduledRun, type ScheduledStatus } from './scheduled_runs';

export interface ScheduledRunSummary {
	startedLabel: string;
	status: ScheduledStatus;
	reason: string | null;
	orgs: number;
	queued: number;
	sent: number;
	failed: number;
}

export interface DigestStatus {
	/** Live config check of this deployment; empty when everything is set. */
	configProblems: string[];
	configSummary: string | null;
	lastRun: ScheduledRunSummary | null;
	/** Latest `claims` expiry & mail cron run, if any. */
	claimsRun: ScheduledRunSummary | null;
	/** The latest cron slot passed with no run recorded since. */
	overdue: boolean;
	nextRunLabel: string | null;
}

const summarize = (run: ScheduledRun | null): ScheduledRunSummary | null =>
	run && {
		startedLabel: fmtMoment(run.started_at),
		status: run.status,
		reason: run.reason,
		orgs: run.orgs,
		queued: run.queued,
		sent: run.sent,
		failed: run.failed
	};

export async function digestStatus(db: D1Database, env: ConfigEnv, now = Date.now()): Promise<DigestStatus> {
	const issues = checkConfig(env);
	const [run, claims] = await Promise.all([latestScheduledRun(db, DIGEST_JOB), latestScheduledRun(db, CLAIMS_JOB)]);
	const slots = dailySlots(DIGEST_CRON, now);
	return {
		configProblems: issues.map((issue) => issue.message),
		configSummary: issues.length > 0 ? describeIssues(issues) : null,
		lastRun: summarize(run),
		claimsRun: summarize(claims),
		overdue: Boolean(run && slots && isOverdue(run.started_at, slots.previous, now)),
		nextRunLabel: slots ? fmtMoment(slots.next) : null
	};
}
