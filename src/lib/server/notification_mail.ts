// Email delivery for notification_outbox rows (assignment, mention, digest).
//
// Routes call ONE helper after queueing rows:
//
//   await scheduleDelivery(event, db, orgId);   // -> Promise<boolean>
//
// It resolves the Worker env (`event.platform.env`) and the link base URL
// (`event.url.origin`), then runs `deliverOutbox` via
// `event.platform.ctx.waitUntil` (off the response path) or, without an
// execution context, awaits it. It never throws; the result is whether email
// delivery is enabled (EMAIL_DELIVERY_ENABLED === 'true') so callers can word
// their flash message.
//
// Delivery rules: rows are sent only while the recipient membership is active
// (removed_at NULL; invited members included), org notifications are on, the
// recipient has not opted out of the row's category (notification_prefs.ts; such
// rows are cancelled, never retried), the
// row is neither cancelled nor sent, and a transaction-bound row's transaction
// is unsuppressed (and at/after the cutoff, mentions excepted). Assignment rows
// are batched into one email per recipient; mention and digest rows are one
// email each. Each row is claimed by bumping `attempts` (max 3) before
// sending; failures record `last_error`, successes stamp `sent_at`. Emails
// never carry invitation tokens. Assignment, digest and mention emails may
// carry each transaction's date, counterparty and signed IDR amount (digest
// facts are read at send time, `digestItems`); comment text never leaves the
// app. Templates: notification_templates.ts.

import type { D1Database } from '#lib/d1.ts';
import { nowMs, qAll } from './db';
import { recordEmail } from './email_log';
import { orgLogoUrl } from './org_logo';
import { parseRolePermissions } from './permissions';
import { sendSmtp, smtpConfig, SmtpError, type SmtpConnect, type SmtpMessage } from './smtp';
import { usableBaseUrl, workerConnect, type MailEnv } from './invitation_mail';
import {
	assignmentMessage, digestMessage, explainMessage, mentionMessage, purposeMessage, type DigestEmailItem, type DigestReason
} from './notification_templates';
import { isIncome } from '#lib/domain.ts';
import { userLocale } from '#lib/i18n.ts';
import { cancelOptedOutRows, notOptedOutSql } from './notification_prefs';
import { digestClaimSummary, type DigestClaimSummary } from './claims/notify';

/** Delivery attempts per row before it is left for good. */
export const MAX_ATTEMPTS = 3;
/** Emails sent per delivery call (bounds Worker time and SMTP sessions). */
export const MAX_EMAILS_PER_CALL = 20;
/** Rows older than this are never emailed (pre-email backlog, stale notices). */
export const MAX_ROW_AGE_MS = 7 * 24 * 3600 * 1000;
/** A claimed row is skipped by concurrent deliveries for this long. */
const LEASE_MS = 5 * 60 * 1000;
const LEASE_PREFIX = 'sending:';
const SCAN_LIMIT = 200;

export interface DeliveryResult {
	sent: number;
	failed: number;
	disabled: boolean;
}

// ------------------------------------------------------------ message model
// Templates live in notification_templates.ts; re-exported for callers.

export {
	ASSIGNMENT_LIST_CAP, EMAIL_LIST_CAP, assignmentMessage, digestMessage, explainMessage, mentionMessage, purposeMessage,
	type AssignmentItem, type DigestEmailItem, type DigestReason, type OrgRef, type Recipient
} from './notification_templates';

/** Transaction ids linked from a stored digest body (`/org/<slug>/transactions/<id>`). */
export function digestTxnIds(body: string, slug: string): number[] {
	const ids: number[] = [];
	const prefix = `/org/${slug}/transactions/`;
	for (const line of body.split('\n')) {
		const at = line.indexOf(prefix);
		if (at < 0) continue;
		const match = /^(\d+)/.exec(line.slice(at + prefix.length));
		if (match) ids.push(Number(match[1]));
	}
	return ids;
}

// ------------------------------------------------------------------ outbox

/** Deliverable outbox row joined with its recipient and transaction. */
export interface OutboxMailRow {
	role_permissions?: string;
	id: number;
	kind: string;
	to_membership_id: number;
	transaction_id: number | null;
	/** Purpose-bound rows (kind 'mention'): the link opens the purpose page. */
	purpose_id: number | null;
	body: string;
	attempts: number;
	email: string;
	name: string;
	invited: number;
	org_name: string;
	org_slug: string;
	/** R2 key of the organization logo (org_logo.ts); null without one. */
	org_logo_key?: string | null;
	txn_date: string | null;
	counterparty: string | null;
	amount_minor: number | null;
	/** users.language of the recipient; null = no saved choice (default `id`). */
	language?: string | null;
	/** Recipient's user id (loaded for digest claim sections). */
	to_user_id?: string | null;
	/** Mention and discussion rows: name of the member who wrote the newest
	 * comment/message before the row was queued (never its text). */
	actor_name?: string | null;
	/** Purpose-bound rows: the purpose's name and the sum of its allocations. */
	purpose_name?: string | null;
	purpose_allocated_minor?: number | null;
}

export interface EmailJob {
	rows: OutboxMailRow[];
	kind: 'assignment' | 'mention' | 'digest' | 'purpose';
}

/** Group deliverable rows into emails: assignment rows -> one email per
 * recipient (input order of first row); mention/digest/purpose -> one per row.
 * Capped at `maxEmails`. Unknown kinds are skipped. */
export function planEmails(rows: readonly OutboxMailRow[], maxEmails = MAX_EMAILS_PER_CALL): EmailJob[] {
	const jobs: EmailJob[] = [];
	const byRecipient = new Map<number, EmailJob>();
	for (const row of rows) {
		if (row.kind === 'assignment') {
			const existing = byRecipient.get(row.to_membership_id);
			if (existing) {
				existing.rows.push(row);
				continue;
			}
			if (jobs.length >= maxEmails) continue;
			const job: EmailJob = { kind: 'assignment', rows: [row] };
			byRecipient.set(row.to_membership_id, job);
			jobs.push(job);
		} else if (row.kind === 'mention' || row.kind === 'digest' || row.kind === 'purpose') {
			if (jobs.length >= maxEmails) continue;
			jobs.push({ kind: row.kind, rows: [row] });
		}
	}
	return jobs;
}

/** Send-time facts of a digest's transactions, by id (`digestItems`). */
export type DigestFacts = ReadonlyMap<number, DigestEmailItem>;

export function messageFor(job: EmailJob, baseUrl: string, digestFacts?: DigestFacts, digestClaims?: DigestClaimSummary): SmtpMessage {
	const first = job.rows[0]!;
	// Absolute so a mail client can fetch it; undefined falls back to the initials monogram.
	const org = { name: first.org_name, slug: first.org_slug, logoUrl: orgLogoUrl({ logo_key: first.org_logo_key }, baseUrl) ?? undefined };
	const recipient = { email: first.email, name: first.name, invited: first.invited !== 0, locale: userLocale(first.language) };
	const txnItems = (rows: readonly OutboxMailRow[]) => rows.filter((row) => row.transaction_id !== null).map((row) => ({
		txnId: row.transaction_id ?? 0,
		date: row.txn_date ?? '',
		counterparty: row.counterparty ?? '',
		amountMinor: row.amount_minor ?? 0
	}));
	const digestIds = job.kind === 'digest' ? digestTxnIds(first.body, first.org_slug) : [];
	const digestList = digestIds.map((id): DigestEmailItem => digestFacts?.get(id) ?? { txnId: id, date: null, counterparty: null, amountMinor: null, reason: null });
	if (parseRolePermissions(first.role_permissions ?? '[]').has('ExplainOwnActions')) {
		const items = job.kind === 'digest'
			? digestList.filter((item) => item.amountMinor !== null).map((item) => ({ txnId: item.txnId, date: item.date ?? '', counterparty: item.counterparty ?? '', amountMinor: item.amountMinor! }))
			: txnItems(job.rows);
		return explainMessage(org, recipient, baseUrl, items);
	}
	if (job.kind === 'assignment') {
		return assignmentMessage(org, recipient, txnItems(job.rows), baseUrl);
	}
	const purpose = { name: first.purpose_name ?? null, allocatedMinor: first.purpose_allocated_minor ?? null, actorName: first.actor_name ?? null };
	if (job.kind === 'mention') {
		if (first.purpose_id !== null && first.purpose_id !== undefined) {
			return purposeMessage(org, recipient, first.purpose_id, baseUrl, false, purpose);
		}
		return mentionMessage(org, recipient, first.transaction_id ?? 0, baseUrl, {
			date: first.txn_date, counterparty: first.counterparty, amountMinor: first.amount_minor, actorName: first.actor_name ?? null
		});
	}
	if (job.kind === 'purpose') {
		return purposeMessage(org, recipient, first.purpose_id ?? 0, baseUrl, true, purpose);
	}
	// With facts loaded, items that are gone (suppressed, deleted) drop out.
	return digestMessage(org, recipient, digestFacts ? digestList.filter((item) => digestFacts.has(item.txnId)) : digestList, baseUrl, digestClaims);
}

/** Why a digest item still waits, from its current row: changes requested,
 * income without notes, an unallocated expense without evidence, otherwise
 * details (explanation, or a purpose's notes/evidence). */
export function digestReason(row: { status: string; amount_minor: number; evidence_count: number; evidence_unavailable_reason: string; allocated: number }): DigestReason {
	if (row.status === 'changes_requested') return 'changes_requested';
	if (isIncome(row.amount_minor)) return 'needs_notes';
	if (!row.allocated && row.evidence_count === 0 && row.evidence_unavailable_reason.trim() === '') return 'needs_evidence';
	return 'needs_details';
}

/** Load the facts a digest email shows (counterparty, amount, date, reason)
 * for its transactions in `orgId`; suppressed transactions are left out. */
export async function digestItems(db: D1Database, orgId: number, txnIds: readonly number[]): Promise<Map<number, DigestEmailItem>> {
	const facts = new Map<number, DigestEmailItem>();
	if (txnIds.length === 0) return facts;
	const rows = await qAll<{ id: number; txn_date: string; counterparty: string; amount_minor: number; status: string; evidence_unavailable_reason: string; evidence_count: number; allocated: number }>(
		db,
		`SELECT t.id,t.txn_date,t.counterparty,t.amount_minor,t.status,t.evidence_unavailable_reason,
		  (SELECT COUNT(*) FROM documents d WHERE d.transaction_id=t.id AND d.kind='evidence' AND d.superseded=0) AS evidence_count,
		  EXISTS(SELECT 1 FROM allocations a WHERE a.transaction_id=t.id) AS allocated
		 FROM transactions t WHERE t.org_id=?1 AND t.suppressed=0 AND t.offset_group_id IS NULL AND t.id IN (SELECT value FROM json_each(?2))`,
		[orgId, JSON.stringify(txnIds)]
	);
	for (const row of rows) {
		facts.set(row.id, { txnId: row.id, date: row.txn_date, counterparty: row.counterparty, amountMinor: row.amount_minor, reason: digestReason(row) });
	}
	return facts;
}

const DELIVERABLE_SQL = `SELECT n.id,n.kind,n.to_membership_id,m.user_id AS to_user_id,n.transaction_id,n.purpose_id,n.body,n.attempts,u.email,u.name,u.language,m.invited,r.permissions AS role_permissions,o.name AS org_name,o.slug AS org_slug,o.logo_key AS org_logo_key,t.txn_date,t.counterparty,t.amount_minor,
  pu.name AS purpose_name,
  (SELECT SUM(a.amount_minor) FROM allocations a WHERE a.purpose_id=pu.id) AS purpose_allocated_minor,
  CASE WHEN n.kind<>'mention' THEN NULL
    WHEN n.purpose_id IS NOT NULL THEN (SELECT au.name FROM purpose_messages pm JOIN memberships am ON am.id=pm.author_membership_id JOIN users au ON au.id=am.user_id
      WHERE pm.purpose_id=n.purpose_id AND pm.org_id=n.org_id AND pm.author_membership_id<>n.to_membership_id AND pm.created_at<=n.created_at ORDER BY pm.created_at DESC, pm.id DESC LIMIT 1)
    ELSE (SELECT au.name FROM comments c JOIN memberships am ON am.id=c.author_membership_id JOIN users au ON au.id=am.user_id
      WHERE c.transaction_id=n.transaction_id AND c.org_id=n.org_id AND c.author_membership_id<>n.to_membership_id AND c.created_at<=n.created_at ORDER BY c.created_at DESC, c.id DESC LIMIT 1)
  END AS actor_name
FROM notification_outbox n
JOIN organizations o ON o.id=n.org_id
JOIN memberships m ON m.id=n.to_membership_id AND m.org_id=o.id
JOIN users u ON u.id=m.user_id
JOIN roles r ON r.id=m.role_id AND r.org_id=o.id
LEFT JOIN transactions t ON t.id=n.transaction_id AND t.org_id=o.id
LEFT JOIN purposes pu ON pu.id=n.purpose_id AND pu.org_id=o.id
WHERE n.org_id=?1 AND o.notifications_enabled=1 AND n.cancelled_at IS NULL AND n.sent_at IS NULL
  AND n.attempts<?2 AND n.created_at>=?3 AND m.removed_at IS NULL
  AND (n.last_error IS NULL OR substr(n.last_error,1,${LEASE_PREFIX.length})<>'${LEASE_PREFIX}' OR CAST(substr(n.last_error,${LEASE_PREFIX.length + 1}) AS INTEGER)<?4)
  AND ${notOptedOutSql('m.user_id', 'n.kind')}
  AND (n.purpose_id IS NULL OR (pu.id IS NOT NULL AND pu.suppressed=0))
  AND (n.transaction_id IS NULL OR (t.id IS NOT NULL AND t.suppressed=0 AND t.offset_group_id IS NULL AND (n.kind='mention' OR o.notification_cutoff_date IS NULL OR t.txn_date>=o.notification_cutoff_date)))
ORDER BY n.id LIMIT ${SCAN_LIMIT}`;

/** Claim each row (attempts CAS + lease) so a concurrent delivery cannot pick
 * it up; returns the rows this call won. */
async function claim(db: D1Database, rows: readonly OutboxMailRow[], now: number): Promise<OutboxMailRow[]> {
	const lease = `${LEASE_PREFIX}${now + LEASE_MS}`;
	const results = await db.batch(rows.map((row) =>
		db.prepare('UPDATE notification_outbox SET attempts=attempts+1,last_error=?1 WHERE id=?2 AND attempts=?3 AND sent_at IS NULL AND cancelled_at IS NULL')
			.bind(lease, row.id, row.attempts)
	));
	return rows.filter((_, index) => (results[index]?.meta?.changes ?? 0) === 1);
}

async function finish(db: D1Database, rows: readonly OutboxMailRow[], failure: string | null, now: number): Promise<void> {
	await db.batch(rows.map((row) =>
		failure === null
			? db.prepare('UPDATE notification_outbox SET sent_at=?1,last_error=NULL WHERE id=?2').bind(now, row.id)
			: db.prepare('UPDATE notification_outbox SET last_error=?1 WHERE id=?2').bind(failure, row.id)
	));
}

const safeError = (cause: unknown) => (cause instanceof SmtpError ? cause.message : 'SMTP delivery failed.');

/** Send this org's deliverable outbox rows (bounded per call). Never throws
 * for SMTP problems: failures are recorded on the rows and retried by a later
 * call until MAX_ATTEMPTS. With EMAIL_DELIVERY_ENABLED !== 'true' nothing is
 * read or written. `connect` is injectable for tests. */
export async function deliverOutbox(
	env: MailEnv,
	db: D1Database,
	orgId: number,
	baseUrl: string,
	connect?: SmtpConnect
): Promise<DeliveryResult> {
	if (env.EMAIL_DELIVERY_ENABLED !== 'true') return { sent: 0, failed: 0, disabled: true };
	if (!usableBaseUrl(baseUrl)) return { sent: 0, failed: 0, disabled: false };
	const now = nowMs();
	// Authoritative opt-out check: rows queued before the user opted out are cancelled, not retried.
	await cancelOptedOutRows(db, orgId, now);
	const rows = await qAll<OutboxMailRow>(db, DELIVERABLE_SQL, [orgId, MAX_ATTEMPTS, now - MAX_ROW_AGE_MS, now]);
	const jobs = planEmails(rows);
	if (jobs.length === 0) return { sent: 0, failed: 0, disabled: false };
	let config;
	try {
		config = smtpConfig(env);
	} catch (cause) {
		// Configuration is not a delivery attempt: surface it on the rows without
		// spending their retries.
		const all = jobs.flatMap((job) => job.rows);
		await finish(db, all, safeError(cause), now);
		return { sent: 0, failed: jobs.length, disabled: false };
	}
	let open = connect;
	if (!open) {
		open = await workerConnect();
	}
	let sent = 0;
	let failed = 0;
	for (const job of jobs) {
		const claimed = await claim(db, job.rows, now);
		if (claimed.length === 0) continue;
		let failure: string | null = null;
		let messageId: string | null = null;
		let message: SmtpMessage;
		try {
			const digestFacts = job.kind === 'digest'
				? await digestItems(db, orgId, digestTxnIds(claimed[0]!.body, claimed[0]!.org_slug))
				: undefined;
			const digestClaims = job.kind === 'digest' && claimed[0]!.to_user_id
				? await digestClaimSummary(db, orgId, claimed[0]!.to_user_id)
				: undefined;
			message = messageFor({ ...job, rows: claimed }, baseUrl, digestFacts, digestClaims);
		} catch {
			// Facts are a nicety: never lose a digest because they could not be read.
			message = messageFor({ ...job, rows: claimed }, baseUrl);
		}
		try {
			await sendSmtp(config, message, open, undefined, (parts) => { messageId = parts.messageId; });
		} catch (cause) {
			failure = safeError(cause);
		}
		await recordEmail(db, { orgId, kind: claimed[0]!.kind, membershipId: claimed[0]!.to_membership_id,
			from: config.from, message, messageId, failure, outboxIds: claimed.map((row) => row.id) });
		await finish(db, claimed, failure, nowMs());
		if (failure === null) sent += 1;
		else failed += 1;
	}
	return { sent, failed, disabled: false };
}

/** The request surface scheduleDelivery needs (a SvelteKit RequestEvent fits). */
export interface DeliveryEvent {
	platform?: App.Platform;
	url: URL;
}

/** Whether this Worker sends email at all. */
export function emailDeliveryEnabled(env: MailEnv | undefined): boolean {
	return env?.EMAIL_DELIVERY_ENABLED === 'true';
}

/** Deliver `orgId`'s pending outbox email after the response when the
 * platform offers `ctx.waitUntil`, otherwise inline. Never throws; resolves to
 * whether email delivery is enabled. */
export async function scheduleDelivery(event: DeliveryEvent, db: D1Database, orgId: number): Promise<boolean> {
	const env = event.platform?.env;
	if (!env || !emailDeliveryEnabled(env)) return false;
	const baseUrl = event.url.origin;
	if (!usableBaseUrl(baseUrl)) {
		console.error('Notification email skipped: request origin is not a usable link base URL.');
		return true;
	}
	const task = deliverOutbox(env, db, orgId, baseUrl).then(
		() => undefined,
		(cause: unknown) => {
			console.error('Notification email delivery failed:', safeError(cause));
		}
	);
	const ctx = event.platform?.ctx;
	if (ctx) ctx.waitUntil(task);
	else await task;
	return true;
}
