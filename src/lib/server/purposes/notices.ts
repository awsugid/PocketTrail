// Link-only purpose notification enqueueing and recipient resolution.
import { exec, nowMs } from '../db';
import { notOptedOutSql } from '../notification_prefs';
import { memActive, type MemRow } from '../rows';
import { mentionRecipients } from '../txns_notify';
import type { D1Database } from '#lib/d1.ts';
import { purposeResponsibles } from './rows';

/** Link-only purpose notice (kind 'mention': one email per row, no financial
 * details). Gates: org notifications enabled, active member holding
 * ViewTransactions, purpose not suppressed. A suppressed transaction never
 * mutes a shared purpose. */
/** Link-only purpose notice (kind 'mention' for discussion messages,
 * 'purpose' for assignments): one email per row, no financial details. Gates:
 * org notifications enabled, active member holding ViewTransactions, purpose
 * not suppressed. A suppressed transaction never mutes a shared purpose.
 * Parameters: ?1 org, ?2 kind, ?3 member, ?4 purpose, ?5 subject, ?6 body,
 * ?7 now. Exported for SQL-level regression tests. */
export const INSERT_PURPOSE_NOTICE_SQL = `INSERT INTO notification_outbox (org_id, kind, to_membership_id, transaction_id, purpose_id, subject, body, created_at)
SELECT ?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7 FROM organizations o
JOIN memberships m ON m.org_id = o.id AND m.id = ?3
JOIN roles r ON r.id = m.role_id AND r.org_id = o.id
JOIN purposes p ON p.id = ?4 AND p.org_id = o.id
WHERE o.id = ?1 AND o.notifications_enabled = 1 AND m.removed_at IS NULL AND p.suppressed = 0
  AND EXISTS (SELECT 1 FROM json_each(r.permissions) WHERE value = 'ViewTransactions')
  AND ${notOptedOutSql('m.user_id', '?2')}`;

export async function enqueuePurposeNotices(
	db: D1Database,
	org: { id: number; name: string; slug: string },
	purposeId: number,
	recipients: readonly number[],
	what: 'discussion' | 'assignment'
): Promise<void> {
	const link = `/org/${org.slug}/purposes/${purposeId}`;
	const [kind, subject, body] =
		what === 'discussion'
			? ['mention', `New discussion message — ${org.name}`, `A purpose discussion you follow has a new message in ${org.name}.\n${link}`]
			: ['purpose', `Purpose assigned to you — ${org.name}`, `You are now responsible for a purpose in ${org.name}.\n${link}`];
	const now = nowMs();
	for (const mid of recipients) {
		await exec(db, INSERT_PURPOSE_NOTICE_SQL, [org.id, kind, mid, purposeId, subject, body, now]);
	}
}

/** Recipients for a discussion message or reassignment: purpose responsibles
 * plus resolved mentions, deduped, author excluded, restricted to members the
 * notice gate can accept (active, ViewTransactions). */
export function purposeNoticeRecipients(
	mems: readonly MemRow[],
	roles: ReadonlyArray<{ id: number; permissions: string }>,
	authorUserId: string,
	purposeResponsibles: readonly number[],
	body: string
): number[] {
	const permissionOf = new Map<number, boolean>();
	for (const m of mems) {
		if (m.removed_at !== null) continue;
		const role = roles.find((r) => r.id === m.role_id);
		permissionOf.set(m.id, role !== undefined && role.permissions.includes('"ViewTransactions"'));
	}
	const eligible = mems.filter((m) => memActive(m) && m.user_id !== authorUserId && (permissionOf.get(m.id) ?? false));
	const cands = eligible.map((m) => ({ id: m.id, handle: m.handle.toLowerCase(), name: m.name.trim() }));
	const mentioned = mentionRecipients(body, cands);
	const out: number[] = [];
	const add = (id: number) => {
		if (!out.includes(id) && eligible.some((m) => m.id === id)) out.push(id);
	};
	for (const id of purposeResponsibles) add(id);
	for (const id of mentioned) add(id);
	return out;
}
