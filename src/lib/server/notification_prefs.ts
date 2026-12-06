// Per-user email notification preferences (CONTEXT.md "Notification preference").
//
// Opt-out storage: `user_notification_optouts` (migration 0030) holds only the
// categories a user turned OFF; no row means on. The choice applies across every
// organization and is independent of an organization's `notifications_enabled`
// and of per-transaction suppression.
//
// Where it is enforced (both, on purpose):
//   - at QUEUE time: the outbox INSERTs (txns_notify.ts, settings.ts, purposes/
//     notices.ts) carry `notOptedOutSql(...)`, and `queueDigest` skips opted-out
//     members, so Email history stays clean;
//   - at SEND time: `cancelOptedOutRows` (notification_mail.ts) cancels pending
//     rows queued before the user opted out, so they are never retried.
// Not opt-out-able: invitations (addressed to an email, not a user) and sign-in
// or security mail; they never consult this module.

import type { D1Database } from '#lib/d1.ts';
import { nowMs, qAll } from './db';

/** Stable category keys (also the CHECK in migration 0030). */
export const NOTIFICATION_CATEGORIES = [
	'claim_pool',
	'claim_updates',
	'claim_queue',
	'digest',
	'mentions',
	'assignments'
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const isNotificationCategory = (value: unknown): value is NotificationCategory =>
	typeof value === 'string' && (NOTIFICATION_CATEGORIES as readonly string[]).includes(value);

/** `notification_outbox.kind` -> category. A kind absent here is not opt-out-able. */
export const CATEGORY_OF_KIND: Readonly<Record<string, NotificationCategory>> = {
	digest: 'digest',
	mention: 'mentions',
	assignment: 'assignments',
	purpose: 'assignments'
};

/** Who a claim email is addressed to; claim kinds map to a different category per audience. */
export type ClaimAudience = 'claimant' | 'pool_reviewer' | 'org_approver';

/** Category of a claim email (`claim_outbox.kind`, work package E), or null if
 * the kind/audience pair is not opt-out-able. The pool-wide "new claim" email goes
 * to pool reviewers (`claim_pool`); the same kind sent to an organization's
 * approvers, and claimant messages to them, is `claim_queue`; anything addressed
 * to the claimant about their own claim is `claim_updates`. */
export function claimCategory(kind: string, audience: ClaimAudience): NotificationCategory | null {
	if (audience === 'claimant') {
		return ['claim_decided', 'claim_paid', 'claim_reminder', 'claim_expired', 'claim_message'].includes(kind)
			? 'claim_updates'
			: null;
	}
	if (kind === 'claim_submitted') return audience === 'pool_reviewer' ? 'claim_pool' : 'claim_queue';
	if (kind === 'claim_message' && audience === 'org_approver') return 'claim_queue';
	return null;
}

/** Pure rule: is `category` switched off in this set of opt-outs? */
export const isOptedOut = (optOuts: ReadonlySet<string>, category: NotificationCategory): boolean => optOuts.has(category);

/** A SQL boolean expression, true when the user is NOT opted out of the category
 * of the outbox kind. `userExpr` is the recipient's user id and `kindExpr` the
 * outbox kind (a column or a bound parameter). Kinds with no category are always
 * allowed. For use inside INSERT ... SELECT gates and delivery queries. */
export function notOptedOutSql(userExpr: string, kindExpr: string): string {
	const cases = Object.entries(CATEGORY_OF_KIND)
		.map(([kind, category]) => `WHEN '${kind}' THEN '${category}'`)
		.join(' ');
	return `NOT EXISTS(SELECT 1 FROM user_notification_optouts oo WHERE oo.user_id=${userExpr} AND oo.category=CASE ${kindExpr} ${cases} END)`;
}

/** Categories the user has switched off. */
export async function optOutsOf(db: D1Database, userId: string): Promise<Set<NotificationCategory>> {
	const rows = await qAll<{ category: string }>(db, 'SELECT category FROM user_notification_optouts WHERE user_id=?1', [userId]);
	return new Set(rows.map((row) => row.category).filter(isNotificationCategory));
}

/** Whether `userId` has switched `category` off. */
export async function optedOut(db: D1Database, userId: string, category: NotificationCategory): Promise<boolean> {
	return (await optOutsOf(db, userId)).has(category);
}

/** The subset of `userIds` that switched `category` off. */
export async function optedOutUserIds(db: D1Database, userIds: readonly string[], category: NotificationCategory): Promise<Set<string>> {
	if (userIds.length === 0) return new Set();
	const holders = userIds.map((_, index) => `?${index + 2}`).join(',');
	const rows = await qAll<{ user_id: string }>(
		db,
		`SELECT user_id FROM user_notification_optouts WHERE category=?1 AND user_id IN (${holders})`,
		[category, ...userIds]
	);
	return new Set(rows.map((row) => row.user_id));
}

/** Replace the user's preferences with exactly these enabled categories (every
 * other category becomes an opt-out). Unknown keys are ignored. */
export async function saveNotificationPreferences(db: D1Database, userId: string, enabled: ReadonlySet<string>): Promise<void> {
	const now = nowMs();
	await db.batch(NOTIFICATION_CATEGORIES.map((category) =>
		enabled.has(category)
			? db.prepare('DELETE FROM user_notification_optouts WHERE user_id=?1 AND category=?2').bind(userId, category)
			: db.prepare('INSERT OR IGNORE INTO user_notification_optouts (user_id, category, created_at) VALUES (?1,?2,?3)').bind(userId, category, now)
	));
}

/** Send-time half of the rule: cancel this organization's pending outbox rows
 * whose recipient has since opted out of the row's category, so they are not
 * retried. Returns how many rows were cancelled. */
export async function cancelOptedOutRows(db: D1Database, orgId: number, now: number = nowMs()): Promise<number> {
	const result = await db.prepare(
		`UPDATE notification_outbox SET cancelled_at=?2 WHERE org_id=?1 AND cancelled_at IS NULL AND sent_at IS NULL
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.id=notification_outbox.to_membership_id AND NOT ${notOptedOutSql('m.user_id', 'notification_outbox.kind')})`
	).bind(orgId, now).run();
	return result.meta?.changes ?? 0;
}

