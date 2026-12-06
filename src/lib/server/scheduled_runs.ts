// Operational record of cron invocations. Writes are best-effort: recording a
// run must never fail the run itself.

import type { D1Database } from '#lib/d1.ts';

export type ScheduledStatus = 'ok' | 'skipped' | 'error';

export interface ScheduledRun {
	id: number;
	job: string;
	started_at: number;
	finished_at: number;
	status: ScheduledStatus;
	reason: string | null;
	orgs: number;
	queued: number;
	sent: number;
	failed: number;
}

export type ScheduledRunEntry = Omit<ScheduledRun, 'id'>;

/** Must match `crons` in wrangler.toml (checked by tests/scheduled_runs.test.ts
 * and scripts/check-worker-build.mjs). */
export const DIGEST_JOB = 'digest';
/** Reimbursement expiry, day-23 reminders and claim outbox delivery (plan §3.8). */
export const CLAIMS_JOB = 'claims';
export const DIGEST_CRON = '0 1 * * *';

export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const REASON_MAX = 500;

/** Reasons may carry exception text; keep them short and single-line. */
export function cleanReason(reason: string | null): string | null {
	if (reason === null) return null;
	const flat = reason.replace(/\s+/g, ' ').trim();
	return flat === '' ? null : flat.slice(0, REASON_MAX);
}

/** Insert the run and prune rows past retention. Returns false (after logging)
 * if D1 refused either, never throws. */
export async function recordScheduledRun(db: D1Database, entry: ScheduledRunEntry): Promise<boolean> {
	try {
		await db
			.prepare(
				'INSERT INTO scheduled_runs (job, started_at, finished_at, status, reason, orgs, queued, sent, failed) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)'
			)
			.bind(entry.job, entry.started_at, entry.finished_at, entry.status, cleanReason(entry.reason), entry.orgs, entry.queued, entry.sent, entry.failed)
			.run();
		await db
			.prepare('DELETE FROM scheduled_runs WHERE started_at < ?1')
			.bind(Date.now() - RETENTION_MS)
			.run();
		return true;
	} catch {
		console.error('Scheduled run record failed.');
		return false;
	}
}

export async function latestScheduledRun(db: D1Database, job: string): Promise<ScheduledRun | null> {
	return db
		.prepare('SELECT * FROM scheduled_runs WHERE job=?1 ORDER BY started_at DESC, id DESC LIMIT 1')
		.bind(job)
		.first<ScheduledRun>();
}

/** Latest and previous firing of a daily "M H * * *" cron (UTC), strictly after
 * / at-or-before `now`. Null for any other cron shape. */
export function dailySlots(cron: string, now: number): { previous: number; next: number } | null {
	const match = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(cron.trim());
	if (!match) return null;
	const minute = Number(match[1]);
	const hour = Number(match[2]);
	if (minute > 59 || hour > 23) return null;
	const date = new Date(now);
	const today = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
	const day = 24 * 60 * 60 * 1000;
	return today <= now ? { previous: today, next: today + day } : { previous: today - day, next: today };
}

/** A run is overdue when the most recent cron slot passed more than `graceMs`
 * ago and no run started since that slot. */
export function isOverdue(lastStartedAt: number, previousSlot: number, now: number, graceMs = 2 * 60 * 60 * 1000): boolean {
	return lastStartedAt < previousSlot && now - previousSlot > graceMs;
}
