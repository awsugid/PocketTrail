// The claim pool and the claim lists (plan §3.2, §3.3; ADR 0012 §2–3). The pool is the one
// cross-organization surface, so every pool query projects ONLY the pool-safe fields through
// `poolClaim`: claimant name, Google avatar, email domain, count of previously approved claims,
// amount, date, description, note, receipt, duplicate warning, instants. Never the full email,
// payout details, thread, filename or organization. The key set is part of the contract
// (tests/claims_access.test.ts asserts it).

import type { D1Database } from '#lib/d1.ts';
import type { ClaimStatus } from '#lib/claims.ts';
import { isoAt } from '#lib/fmt.ts';
import { exec, nowMs, qAll } from '../db';
import { googlePicture } from '../profile';
import { accessibleClaim, isPoolReviewer, memberAccess, poolReviewerOrgs, type ReviewerOrg } from './access';
import { SAME_DETAILS_SQL, SAME_RECEIPT_SQL } from './dupes';
import { ClaimError } from './errors';
import { claimFileUrl, claimRecord, emailDomain, type ClaimRecord } from './records';
import type { ClaimRow } from './rows';

export type DuplicateReason = 'same_receipt' | 'same_details';

/** What a pool reviewer may know about the claimant. */
export interface PoolClaimant {
	name: string;
	/** Google-hosted avatar URL from `users.picture`, or null. */
	avatarUrl: string | null;
	/** `@gmail.com`: the part after the last `@`, lowercased. */
	emailDomain: string;
	/** Claims of this claimant previously approved or paid, in any organization. */
	approvedClaimCount: number;
}

export interface PoolClaim {
	id: number;
	/** For the compare-and-swap in Approve / Request changes / Decline. */
	revision: number;
	claimant: PoolClaimant;
	amountMinor: number;
	/** YYYY-MM-DD. */
	purchaseDate: string;
	description: string;
	eventNote: string;
	receipt: { url: string; contentType: string } | null;
	possibleDuplicate: boolean;
	duplicateReasons: DuplicateReason[];
	submittedAt: string;
	expiresAt: string | null;
	/** The viewer's own claim: shown read-only ("ini punya kamu"), never decidable. */
	isOwn: boolean;
	/** The viewer chose to hide it (only listed with `includeIgnored`). */
	ignored: boolean;
}

/** The SELECT shape behind a pool projection; contains the email so `poolClaim` can reduce it to a domain. */
export interface PoolRow {
	id: number;
	revision: number;
	claimant_user_id: string;
	claimant_name: string;
	claimant_picture: string | null;
	claimant_email: string;
	approved_count: number;
	amount_minor: number;
	purchase_date: string;
	description: string;
	event_note: string;
	receipt_file_id: number | null;
	receipt_content_type: string | null;
	same_receipt: number;
	same_details: number;
	submitted_at: number;
	expires_at: number | null;
	ignored: number;
}

/** The single pool projection. Add a field here only if ADR 0012 §3 allows it, and update the key-set test. */
export function poolClaim(row: PoolRow, viewerUserId: string): PoolClaim {
	const duplicateReasons: DuplicateReason[] = [];
	if (row.same_receipt === 1) duplicateReasons.push('same_receipt');
	if (row.same_details === 1) duplicateReasons.push('same_details');
	return {
		id: row.id,
		revision: row.revision,
		claimant: {
			name: row.claimant_name,
			avatarUrl: row.claimant_picture === null ? null : googlePicture(row.claimant_picture),
			emailDomain: emailDomain(row.claimant_email),
			approvedClaimCount: row.approved_count
		},
		amountMinor: row.amount_minor,
		purchaseDate: row.purchase_date,
		description: row.description,
		eventNote: row.event_note,
		receipt: row.receipt_file_id === null ? null : { url: claimFileUrl(row.receipt_file_id), contentType: row.receipt_content_type ?? 'application/octet-stream' },
		possibleDuplicate: duplicateReasons.length > 0,
		duplicateReasons,
		submittedAt: isoAt(row.submitted_at),
		expiresAt: row.expires_at === null ? null : isoAt(row.expires_at),
		isOwn: row.claimant_user_id === viewerUserId,
		ignored: row.ignored === 1
	};
}

/** Columns shared by every claim list: claimant identity, approved count, live receipt, duplicate flags. */
export const CLAIM_LIST_COLUMNS = `c.id, c.revision, c.claimant_user_id, u.name AS claimant_name, u.picture AS claimant_picture, u.email AS claimant_email,
 (SELECT COUNT(*) FROM claims p WHERE p.claimant_user_id = c.claimant_user_id AND p.status IN ('approved','paid') AND p.id <> c.id) AS approved_count,
 c.amount_minor, c.purchase_date, c.description, c.event_note,
 (SELECT f.id FROM claim_files f WHERE f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0 ORDER BY f.id DESC LIMIT 1) AS receipt_file_id,
 (SELECT f.content_type FROM claim_files f WHERE f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0 ORDER BY f.id DESC LIMIT 1) AS receipt_content_type,
 ${SAME_RECEIPT_SQL} AS same_receipt, ${SAME_DETAILS_SQL} AS same_details, c.submitted_at, c.expires_at`;

export interface PoolListOptions {
	/** Also list the claims the viewer ignored (marked `ignored`). */
	includeIgnored?: boolean;
	/** At most this many, oldest first. Default 200. */
	limit?: number;
}

/**
 * Pooled claims waiting for a decision, oldest first, for a pool reviewer (the viewer's own claim
 * included, read-only). Throws `forbidden` for anyone who cannot see the pool.
 */
export async function listPoolClaims(db: D1Database, viewerUserId: string, options: PoolListOptions = {}): Promise<PoolClaim[]> {
	if (!(await isPoolReviewer(db, viewerUserId))) throw new ClaimError('forbidden', 'You cannot see the claim pool.');
	const rows = await qAll<PoolRow>(
		db,
		`SELECT ${CLAIM_LIST_COLUMNS},
		   EXISTS(SELECT 1 FROM user_dismissals d WHERE d.user_id = ?1 AND d.key = 'claim:' || c.id) AS ignored
		 FROM claims c JOIN users u ON u.id = c.claimant_user_id
		 WHERE c.org_id IS NULL AND c.status = 'waiting'
		   AND (?2 = 1 OR NOT EXISTS(SELECT 1 FROM user_dismissals d WHERE d.user_id = ?1 AND d.key = 'claim:' || c.id))
		 ORDER BY c.submitted_at, c.id LIMIT ?3`,
		[viewerUserId, options.includeIgnored ? 1 : 0, options.limit ?? 200]
	);
	return rows.map((row) => poolClaim(row, viewerUserId));
}

/** Number of pooled claims the viewer still has to look at (for the shell badge); 0 for non-reviewers. */
export async function poolClaimCount(db: D1Database, viewerUserId: string): Promise<number> {
	if (!(await isPoolReviewer(db, viewerUserId))) return 0;
	const rows = await qAll<{ n: number }>(
		db,
		`SELECT COUNT(*) AS n FROM claims c WHERE c.org_id IS NULL AND c.status = 'waiting' AND c.claimant_user_id <> ?1
		 AND NOT EXISTS(SELECT 1 FROM user_dismissals d WHERE d.user_id = ?1 AND d.key = 'claim:' || c.id)`,
		[viewerUserId]
	);
	return rows[0]?.n ?? 0;
}

/** Hides a pooled claim for this reviewer only ("Lewati"). Reuses `user_dismissals` with key `claim:<id>`. */
export async function ignoreClaim(db: D1Database, viewerUserId: string, claimId: number): Promise<void> {
	const found = await accessibleClaim(db, viewerUserId, claimId);
	if (!found || !found.capabilities.canIgnore) throw new ClaimError('not_found', 'Claim not found.');
	await exec(db, "INSERT OR IGNORE INTO user_dismissals(user_id,key,dismissed_at) VALUES(?1,?2,?3)", [viewerUserId, `claim:${claimId}`, nowMs()]);
}

/** Brings an ignored claim back for this reviewer. Idempotent; needs no access to the claim. */
export async function unignoreClaim(db: D1Database, viewerUserId: string, claimId: number): Promise<void> {
	await exec(db, 'DELETE FROM user_dismissals WHERE user_id = ?1 AND key = ?2', [viewerUserId, `claim:${claimId}`]);
}

/** The organizations for the Approve / Request changes picker (never lists an org the viewer does not review in). */
export const reviewerOrgChoices = (db: D1Database, viewerUserId: string): Promise<ReviewerOrg[]> => poolReviewerOrgs(db, viewerUserId);

// ---- The claimant's own list ----

export interface OwnClaim {
	claim: ClaimRecord;
	/** The owning organization's name, shown to the claimant only once it owns the claim (ADR 0012 §6). */
	orgName: string | null;
	receipt: { url: string; contentType: string } | null;
	possibleDuplicate: boolean;
	duplicateReasons: DuplicateReason[];
}

/** Every claim of the user, newest first, with each one's status and (once owned) organization name. */
export async function listOwnClaims(db: D1Database, userId: string): Promise<OwnClaim[]> {
	const rows = await qAll<ClaimRow & { org_name: string | null; receipt_file_id: number | null; receipt_content_type: string | null; same_receipt: number; same_details: number }>(
		db,
		`SELECT c.*, o.name AS org_name,
		   (SELECT f.id FROM claim_files f WHERE f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0 ORDER BY f.id DESC LIMIT 1) AS receipt_file_id,
		   (SELECT f.content_type FROM claim_files f WHERE f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0 ORDER BY f.id DESC LIMIT 1) AS receipt_content_type,
		   ${SAME_RECEIPT_SQL} AS same_receipt, ${SAME_DETAILS_SQL} AS same_details
		 FROM claims c LEFT JOIN organizations o ON o.id = c.org_id WHERE c.claimant_user_id = ?1 ORDER BY c.id DESC`,
		[userId]
	);
	return rows.map((row) => {
		const duplicateReasons: DuplicateReason[] = [];
		if (row.same_receipt === 1) duplicateReasons.push('same_receipt');
		if (row.same_details === 1) duplicateReasons.push('same_details');
		return {
			claim: claimRecord(row),
			orgName: row.org_name,
			receipt: row.receipt_file_id === null ? null : { url: claimFileUrl(row.receipt_file_id), contentType: row.receipt_content_type ?? 'application/octet-stream' },
			possibleDuplicate: duplicateReasons.length > 0,
			duplicateReasons
		};
	});
}

// ---- The owning organization's queue ----

/** What an owning organization may know about the claimant: the pool fields plus the full email. */
export interface OrgClaimant extends PoolClaimant {
	userId: string;
	email: string;
}

export interface OrgClaim {
	claim: ClaimRecord;
	claimant: OrgClaimant;
	receipt: { url: string; contentType: string } | null;
	possibleDuplicate: boolean;
	duplicateReasons: DuplicateReason[];
}

export interface OrgClaimListOptions {
	/** Default: everything the queue shows (waiting, changes requested, approved, paid). */
	statuses?: readonly ClaimStatus[];
	limit?: number;
}

/** The organization's claim queue for a ViewTransactions member (resubmitted, approved-unpaid, paid, …). Throws `forbidden` otherwise. */
export async function listOrgClaims(db: D1Database, viewerUserId: string, orgId: number, options: OrgClaimListOptions = {}): Promise<OrgClaim[]> {
	const access = await memberAccess(db, viewerUserId, orgId);
	if (!access || !access.permissions.has('ViewTransactions')) throw new ClaimError('forbidden', 'You cannot see this organization\'s claims.');
	const statuses = options.statuses ?? (['waiting', 'changes_requested', 'approved', 'paid'] as const);
	const rows = await qAll<PoolRow & ClaimRow>(
		db,
		`SELECT ${CLAIM_LIST_COLUMNS}, c.status, c.org_id, c.purpose_id, c.taken_at, c.decided_at, c.decision_note, c.paid_at, c.closed_at, c.resubmitted_at,
		   c.changes_requested_at, c.reminded_at, c.created_at, c.updated_at, 0 AS ignored
		 FROM claims c JOIN users u ON u.id = c.claimant_user_id
		 WHERE c.org_id = ?1 AND c.status IN (SELECT value FROM json_each(?2)) ORDER BY c.id DESC LIMIT ?3`,
		[orgId, JSON.stringify(statuses), options.limit ?? 200]
	);
	return rows.map((row) => {
		const pool = poolClaim(row, viewerUserId);
		return {
			claim: claimRecord(row),
			claimant: { ...pool.claimant, userId: row.claimant_user_id, email: row.claimant_email },
			receipt: pool.receipt,
			possibleDuplicate: pool.possibleDuplicate,
			duplicateReasons: pool.duplicateReasons
		};
	});
}
