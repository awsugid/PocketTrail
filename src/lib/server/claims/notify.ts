// Claim outbox delivery and digest claim summaries (plan §3.7, §3.13).
//
// `claim_outbox` rows are written in the same D1 batch as each claim action
// (submit, decide, pay, thread message, expiry, day-23 reminder). Delivery here
// enforces:
//   1. Per-user opt-out preferences (`user_notification_optouts`), mapped by
//      `(kind, audience)` via `claimCategory` — opted-out rows are cancelled
//      with `skipped_reason = 'opted_out'`.
//   2. Staleness checks (e.g. a pooled claim already taken/withdrawn before
//      delivery ran, or a recipient no longer a reviewer/approver) — cancelled
//      with `skipped_reason = 'stale'`.
//   3. Per-user deduplication and the daily pool-email cap
//      (`CLAIM_POOL_DAILY_CAP = 20` per 24 hours; anything beyond is cancelled
//      with `skipped_reason = 'daily_cap'` and still included in the weekly
//      digest).
//   4. Org-stage emails (`org_id IS NOT NULL`) are also logged in `email_log`
//      for the owning organization's Email history; pool-stage emails stay
//      logged on `claim_outbox` itself.

import type { ClaimOutboxKind, ClaimStatus } from '#lib/claims.ts';
import type { D1Database } from '#lib/d1.ts';
import { userLocale } from '#lib/i18n.ts';
import { qAll, qOne } from '../db';
import { recordEmail } from '../email_log';
import { usableBaseUrl, workerConnect, type MailEnv } from '../invitation_mail';
import { emailDeliveryEnabled, type DeliveryEvent, type DeliveryResult } from '../notification_mail';
import { claimCategory, optOutsOf, type ClaimAudience } from '../notification_prefs';
import { orgLogoUrl } from '../org_logo';
import { sendSmtp, smtpConfig, SmtpError, type SmtpConnect } from '../smtp';
import { claimEmailMessage, type ClaimEmailOrg } from './templates';

const MAX_ATTEMPTS = 3;
const MAX_ROW_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 5 * 60 * 1000;
const LEASE_PREFIX = 'sending:';
const SCAN_LIMIT = 80;

/** Maximum immediate "new claim in the pool" emails per reviewer per 24 hours.
 * Claims beyond this cap stay visible in the app and in the weekly digest. */
export const CLAIM_POOL_DAILY_CAP = 20;

interface PendingClaimMailRow {
	id: number;
	kind: ClaimOutboxKind;
	claim_id: number;
	to_user_id: string;
	org_id: number | null;
	created_at: number;
	attempts: number;
	to_email: string;
	to_name: string;
	to_language: string | null;
	claim_status: ClaimStatus;
	claim_org_id: number | null;
	claim_claimant_user_id: string;
	claim_amount_minor: number;
	claim_purchase_date: string;
	claim_description: string;
	claimant_name: string;
	org_name: string | null;
	org_slug: string | null;
	org_logo_key: string | null;
	to_membership_id: number | null;
	still_pool_reviewer: number;
	still_org_approver: number;
}

const PENDING_SQL = `SELECT co.id, co.kind, co.claim_id, co.to_user_id, co.org_id, co.created_at, co.attempts,
  tu.email AS to_email, tu.name AS to_name, tu.language AS to_language,
  c.status AS claim_status, c.org_id AS claim_org_id, c.claimant_user_id AS claim_claimant_user_id,
  c.amount_minor AS claim_amount_minor, c.purchase_date AS claim_purchase_date, c.description AS claim_description,
  cu.name AS claimant_name,
  o.name AS org_name, o.slug AS org_slug, o.logo_key AS org_logo_key,
  (SELECT m.id FROM memberships m WHERE m.org_id = co.org_id AND m.user_id = co.to_user_id AND m.removed_at IS NULL LIMIT 1) AS to_membership_id,
  EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rm.user_id = co.to_user_id) AS still_pool_reviewer,
  CASE WHEN co.org_id IS NULL THEN 0 ELSE EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rc.org_id = co.org_id AND rm.user_id = co.to_user_id) END AS still_org_approver
FROM claim_outbox co
JOIN claims c ON c.id = co.claim_id
JOIN users tu ON tu.id = co.to_user_id
JOIN users cu ON cu.id = c.claimant_user_id
LEFT JOIN organizations o ON o.id = co.org_id
WHERE co.sent_at IS NULL AND co.cancelled_at IS NULL AND co.attempts < ?1 AND co.created_at >= ?2
  AND (co.last_error IS NULL OR substr(co.last_error, 1, ${LEASE_PREFIX.length}) <> '${LEASE_PREFIX}' OR CAST(substr(co.last_error, ${LEASE_PREFIX.length + 1}) AS INTEGER) < ?3)
ORDER BY co.id LIMIT ${SCAN_LIMIT}`;

/** Audience of a `claim_outbox` row, matching `notification_prefs.ts`. */
export function audienceOf(row: Pick<PendingClaimMailRow, 'to_user_id' | 'claim_claimant_user_id' | 'org_id'>): ClaimAudience {
	if (row.to_user_id === row.claim_claimant_user_id) return 'claimant';
	return row.org_id === null ? 'pool_reviewer' : 'org_approver';
}

function staleReason(row: PendingClaimMailRow, audience: ClaimAudience): string | null {
	if (audience === 'pool_reviewer') {
		if (!row.still_pool_reviewer) return 'stale';
		if (row.claim_org_id !== null || row.claim_status !== 'waiting') return 'stale';
	}
	if (audience === 'org_approver') {
		if (!row.still_org_approver) return 'stale';
		if (row.kind === 'claim_submitted' && row.claim_status !== 'waiting') return 'stale';
	}
	if (row.kind === 'claim_reminder' && row.claim_status !== 'changes_requested') return 'stale';
	return null;
}

async function cancelRow(db: D1Database, id: number, now: number, reason: string): Promise<void> {
	await db
		.prepare('UPDATE claim_outbox SET cancelled_at = ?1, skipped_reason = ?2 WHERE id = ?3 AND sent_at IS NULL AND cancelled_at IS NULL')
		.bind(now, reason, id)
		.run();
}

async function claimRow(db: D1Database, id: number, attempts: number, now: number): Promise<boolean> {
	const lease = `${LEASE_PREFIX}${now + LEASE_MS}`;
	const result = await db
		.prepare('UPDATE claim_outbox SET attempts = attempts + 1, last_error = ?1 WHERE id = ?2 AND attempts = ?3 AND sent_at IS NULL AND cancelled_at IS NULL')
		.bind(lease, id, attempts)
		.run();
	return (result.meta?.changes ?? 0) === 1;
}

async function finishRow(db: D1Database, id: number, failure: string | null, now: number): Promise<void> {
	if (failure === null) {
		await db.prepare('UPDATE claim_outbox SET sent_at = ?1, last_error = NULL WHERE id = ?2').bind(now, id).run();
	} else {
		await db.prepare('UPDATE claim_outbox SET last_error = ?1 WHERE id = ?2').bind(failure, id).run();
	}
}

const safeError = (cause: unknown): string => (cause instanceof SmtpError ? cause.message : 'SMTP delivery failed.');

export interface ClaimDeliveryResult extends DeliveryResult {
	skipped: number;
}

/**
 * Delivers pending `claim_outbox` rows (bounded per call). Applies opt-outs,
 * staleness checks, per-user dedup and the daily pool-email cap before opening
 * SMTP. Never throws for SMTP failures.
 */
export async function deliverClaimOutbox(
	env: MailEnv,
	db: D1Database,
	baseUrl: string,
	connect?: SmtpConnect,
	now: number = Date.now(),
	dailyCap: number = CLAIM_POOL_DAILY_CAP
): Promise<ClaimDeliveryResult> {
	if (env.EMAIL_DELIVERY_ENABLED !== 'true') return { sent: 0, failed: 0, skipped: 0, disabled: true };
	if (!usableBaseUrl(baseUrl)) return { sent: 0, failed: 0, skipped: 0, disabled: false };

	const rows = await qAll<PendingClaimMailRow>(db, PENDING_SQL, [MAX_ATTEMPTS, now - MAX_ROW_AGE_MS, now]);
	if (rows.length === 0) return { sent: 0, failed: 0, skipped: 0, disabled: false };

	// Cache per-user opt-outs and recent pool sends across this batch.
	const optOutsByUser = new Map<string, Set<string>>();
	const poolSentByUser = new Map<string, number>();
	const seenPool = new Set<string>();
	const deliverable: Array<{ row: PendingClaimMailRow; audience: ClaimAudience }> = [];
	let skipped = 0;

	for (const row of rows) {
		const audience = audienceOf(row);
		const category = claimCategory(row.kind, audience);
		if (category !== null) {
			let optOuts = optOutsByUser.get(row.to_user_id);
			if (!optOuts) {
				optOuts = await optOutsOf(db, row.to_user_id);
				optOutsByUser.set(row.to_user_id, optOuts);
			}
			if (optOuts.has(category)) {
				await cancelRow(db, row.id, now, 'opted_out');
				skipped += 1;
				continue;
			}
		}

		const stale = staleReason(row, audience);
		if (stale !== null) {
			await cancelRow(db, row.id, now, stale);
			skipped += 1;
			continue;
		}

		if (audience === 'pool_reviewer' && row.kind === 'claim_submitted') {
			const dedupKey = `${row.to_user_id}:${row.claim_id}`;
			if (seenPool.has(dedupKey)) {
				await cancelRow(db, row.id, now, 'duplicate');
				skipped += 1;
				continue;
			}
			seenPool.add(dedupKey);
			let count = poolSentByUser.get(row.to_user_id);
			if (count === undefined) {
				const prior = await qOne<{ n: number }>(
					db,
					`SELECT COUNT(*) AS n FROM claim_outbox
					 WHERE to_user_id = ?1 AND kind = 'claim_submitted' AND org_id IS NULL AND sent_at IS NOT NULL AND sent_at >= ?2`,
					[row.to_user_id, now - DAY_MS]
				);
				count = prior?.n ?? 0;
			}
			if (count >= dailyCap) {
				await cancelRow(db, row.id, now, 'daily_cap');
				skipped += 1;
				continue;
			}
			poolSentByUser.set(row.to_user_id, count + 1);
		}

		deliverable.push({ row, audience });
	}

	if (deliverable.length === 0) return { sent: 0, failed: 0, skipped, disabled: false };

	let config;
	try {
		config = smtpConfig(env);
	} catch (cause) {
		const errorText = safeError(cause);
		for (const { row } of deliverable) await finishRow(db, row.id, errorText, now);
		return { sent: 0, failed: deliverable.length, skipped, disabled: false };
	}

	const open = connect ?? (await workerConnect());
	let sent = 0;
	let failed = 0;

	for (const { row, audience } of deliverable) {
		if (!(await claimRow(db, row.id, row.attempts, now))) continue;
		const org: ClaimEmailOrg | null =
			row.org_id !== null && row.org_name && row.org_slug
				? { name: row.org_name, slug: row.org_slug, logoUrl: orgLogoUrl({ logo_key: row.org_logo_key }, baseUrl) ?? undefined }
				: null;
		const message = claimEmailMessage({
			kind: row.kind,
			audience,
			claim: {
				id: row.claim_id,
				status: row.claim_status,
				amountMinor: row.claim_amount_minor,
				purchaseDate: row.claim_purchase_date,
				description: row.claim_description,
				claimantName: row.claimant_name
			},
			org,
			recipient: { email: row.to_email, name: row.to_name, locale: userLocale(row.to_language) },
			baseUrl
		});
		let failure: string | null = null;
		let messageId: string | null = null;
		try {
			await sendSmtp(config, message, open, undefined, (parts) => { messageId = parts.messageId; });
		} catch (cause) {
			failure = safeError(cause);
		}
		if (row.org_id !== null) {
			await recordEmail(db, {
				orgId: row.org_id,
				kind: row.kind,
				membershipId: row.to_membership_id,
				from: config.from,
				message,
				messageId,
				failure
			});
		}
		await finishRow(db, row.id, failure, Date.now());
		if (failure === null) sent += 1;
		else failed += 1;
	}

	return { sent, failed, skipped, disabled: false };
}

/** Deliver pending `claim_outbox` rows after the response when `ctx.waitUntil`
 * exists, otherwise inline. Never throws. */
export async function scheduleClaimDelivery(event: DeliveryEvent, db: D1Database): Promise<boolean> {
	const env = event.platform?.env;
	if (!env || !emailDeliveryEnabled(env)) return false;
	const baseUrl = event.url.origin;
	if (!usableBaseUrl(baseUrl)) {
		console.error('Claim email skipped: request origin is not a usable link base URL.');
		return true;
	}
	const task = deliverClaimOutbox(env, db, baseUrl).then(
		() => undefined,
		(cause: unknown) => {
			console.error('Claim email delivery failed:', safeError(cause));
		}
	);
	const ctx = event.platform?.ctx;
	if (ctx) ctx.waitUntil(task);
	else await task;
	return true;
}

// ---- Weekly digest integration (plan §3.7) ----

export interface DigestOrgClaimItem {
	id: number;
	amountMinor: number;
	purchaseDate: string;
	description: string;
	claimantName: string;
}

export interface DigestClaimSummary {
	/** Pooled claims waiting for this reviewer (non-own, non-ignored). Zero unless
	 * this organization is the user's lowest-id notifications-enabled reviewer org. */
	poolCount: number;
	/** Waiting claims owned by this organization (non-own), when the user approves here. */
	orgClaims: DigestOrgClaimItem[];
}

/**
 * The lowest organization id where `userId` is an active approver (`expense_review_candidates`)
 * AND the organization has `notifications_enabled = 1`. The pool section of the weekly digest
 * attaches only to that one organization's digest, so a multi-org reviewer sees it once.
 */
export async function primaryPoolDigestOrgId(db: D1Database, userId: string): Promise<number | null> {
	const row = await qOne<{ org_id: number }>(
		db,
		`SELECT MIN(o.id) AS org_id
		 FROM expense_review_candidates rc
		 JOIN memberships m ON m.id = rc.membership_id
		 JOIN organizations o ON o.id = rc.org_id
		 WHERE m.user_id = ?1 AND o.notifications_enabled = 1`,
		[userId]
	);
	return row?.org_id ?? null;
}

/** Active pooled claims visible to `userId` (excluding own claims and ignored claims). */
export async function pendingPoolCountFor(db: D1Database, userId: string): Promise<number> {
	const row = await qOne<{ n: number }>(
		db,
		`SELECT COUNT(*) AS n FROM claims c
		 WHERE c.org_id IS NULL AND c.status = 'waiting' AND c.claimant_user_id <> ?1
		   AND NOT EXISTS(SELECT 1 FROM user_dismissals d WHERE d.user_id = ?1 AND d.key = 'claim:' || c.id)`,
		[userId]
	);
	return row?.n ?? 0;
}

/**
 * Computes the claim digest section for one recipient in `orgId`:
 * - `poolCount`: only when `orgId` is the user's lowest-id notifications-enabled reviewer org;
 * - `orgClaims`: waiting claims owned by `orgId` (excluding the user's own), when the user approves in `orgId`.
 */
export async function digestClaimSummary(db: D1Database, orgId: number, userId: string): Promise<DigestClaimSummary> {
	const isApproverHere = (await qOne(
		db,
		`SELECT 1 AS ok FROM expense_review_candidates rc JOIN memberships m ON m.id = rc.membership_id WHERE rc.org_id = ?1 AND m.user_id = ?2`,
		[orgId, userId]
	)) !== null;
	if (!isApproverHere) return { poolCount: 0, orgClaims: [] };

	const primaryOrg = await primaryPoolDigestOrgId(db, userId);
	const poolCount = primaryOrg === orgId ? await pendingPoolCountFor(db, userId) : 0;

	const orgRows = await qAll<{ id: number; amount_minor: number; purchase_date: string; description: string; claimant_name: string }>(
		db,
		`SELECT c.id, c.amount_minor, c.purchase_date, c.description, u.name AS claimant_name
		 FROM claims c JOIN users u ON u.id = c.claimant_user_id
		 WHERE c.org_id = ?1 AND c.status = 'waiting' AND c.claimant_user_id <> ?2
		 ORDER BY c.submitted_at, c.id LIMIT 20`,
		[orgId, userId]
	);
	return {
		poolCount,
		orgClaims: orgRows.map((row) => ({
			id: row.id,
			amountMinor: row.amount_minor,
			purchaseDate: row.purchase_date,
			description: row.description,
			claimantName: row.claimant_name
		}))
	};
}

/**
 * Active approver membership IDs of `orgId` who should receive a digest for claims
 * even if they owe zero transactions: either they have owning-org waiting claims here,
 * or they have pooled waiting claims and `orgId` is their primary pool-digest organization.
 */
export async function claimDigestReviewerMemberships(db: D1Database, orgId: number): Promise<Array<{ membershipId: number; userId: string }>> {
	const approvers = await qAll<{ membership_id: number; user_id: string }>(
		db,
		`SELECT rc.membership_id, m.user_id
		 FROM expense_review_candidates rc JOIN memberships m ON m.id = rc.membership_id
		 WHERE rc.org_id = ?1 ORDER BY rc.membership_id`,
		[orgId]
	);
	const result: Array<{ membershipId: number; userId: string }> = [];
	for (const approver of approvers) {
		const summary = await digestClaimSummary(db, orgId, approver.user_id);
		if (summary.poolCount > 0 || summary.orgClaims.length > 0) {
			result.push({ membershipId: approver.membership_id, userId: approver.user_id });
		}
	}
	return result;
}
