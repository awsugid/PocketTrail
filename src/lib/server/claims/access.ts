// Who may do what to a claim (plan §3.2, ADR 0012). Three live predicates, no
// change to permissions.ts's per-organization rule:
//
//  * claimant     the signed-in user is `claims.claimant_user_id` (no membership needed);
//  * pool reviewer an active, joined membership whose role grants ApproveTransactions and
//                 not ExplainOwnActions, in at least one organization (the same definition as
//                 the `expense_review_candidates` view the write statements use);
//  * owner        the user's own membership in `claims.org_id`, evaluated with that
//                 organization's role only.
//
// `claimCapabilities` is the pure decision table, tested as a matrix. The write
// services re-enforce the same rules in the SQL of each statement (first-wins CAS,
// like `decideExpense()`), so a stale capability can never become a write.
// A claimant is never an approver of their own claim, whatever else they are.

import type { D1Database } from '#lib/d1.ts';
import type { ClaimStatus } from '#lib/claims.ts';
import { CLOSED_CLAIM_STATUSES } from '#lib/claims.ts';
import { qAll, qOne } from '../db';
import { permissionsFor, type Permission } from '../permissions';
import type { ClaimFileRow, ClaimRow } from './rows';

/** A viewer's live membership in one organization. */
export interface MemberAccess {
	orgId: number;
	membershipId: number;
	/** Already collapsed for ExplainOwnActions, like `permissionsFor`. */
	permissions: ReadonlySet<Permission>;
}

/** The viewer's active, joined membership in `orgId`, or null. */
export async function memberAccess(db: D1Database, userId: string, orgId: number): Promise<MemberAccess | null> {
	const row = await qOne<{ id: number; role_id: number; permissions: string }>(
		db,
		`SELECT m.id, m.role_id, r.permissions FROM memberships m JOIN roles r ON r.id = m.role_id AND r.org_id = m.org_id
		 WHERE m.user_id = ?1 AND m.org_id = ?2 AND m.removed_at IS NULL AND m.invited = 0`,
		[userId, orgId]
	);
	if (!row) return null;
	const permissions = permissionsFor([{ userId, roleId: row.role_id, active: true }], [{ id: row.role_id, permissions: row.permissions }], userId);
	return { orgId, membershipId: row.id, permissions };
}

/** An organization where the user may take pooled claims. */
export interface ReviewerOrg {
	id: number;
	slug: string;
	name: string;
	membershipId: number;
}

/** Organizations where the user may approve (the Approve / Request changes org picker), by name. */
export async function poolReviewerOrgs(db: D1Database, userId: string): Promise<ReviewerOrg[]> {
	const rows = await qAll<{ id: number; slug: string; name: string; membership_id: number }>(
		db,
		`SELECT o.id, o.slug, o.name, m.id AS membership_id
		 FROM expense_review_candidates c JOIN memberships m ON m.id = c.membership_id JOIN organizations o ON o.id = c.org_id
		 WHERE m.user_id = ?1 ORDER BY o.name, o.id`,
		[userId]
	);
	return rows.map((row) => ({ id: row.id, slug: row.slug, name: row.name, membershipId: row.membership_id }));
}

/** Non-empty means the user can see the claim pool. */
export async function isPoolReviewer(db: D1Database, userId: string): Promise<boolean> {
	const row = await qOne(
		db,
		'SELECT 1 AS ok FROM expense_review_candidates c JOIN memberships m ON m.id = c.membership_id WHERE m.user_id = ?1 LIMIT 1',
		[userId]
	);
	return row !== null;
}

/** Every user who can see the pool, once each, minus `exceptUserId` (the claimant). */
export async function poolReviewerUserIds(db: D1Database, exceptUserId: string): Promise<string[]> {
	const rows = await qAll<{ user_id: string }>(
		db,
		`SELECT DISTINCT m.user_id FROM expense_review_candidates c JOIN memberships m ON m.id = c.membership_id
		 WHERE m.user_id <> ?1 ORDER BY m.user_id`,
		[exceptUserId]
	);
	return rows.map((row) => row.user_id);
}

/** The organization's approvers, once each, minus `exceptUserId` (the claimant). */
export async function orgApproverUserIds(db: D1Database, orgId: number, exceptUserId: string): Promise<string[]> {
	const rows = await qAll<{ user_id: string }>(
		db,
		`SELECT DISTINCT m.user_id FROM expense_review_candidates c JOIN memberships m ON m.id = c.membership_id
		 WHERE c.org_id = ?1 AND m.user_id <> ?2 ORDER BY m.user_id`,
		[orgId, exceptUserId]
	);
	return rows.map((row) => row.user_id);
}

// ---- The decision table ----

export type ClaimRole = 'claimant' | 'owner' | 'pool_reviewer';

/** What the capability table needs to know about the claim. */
export interface ClaimFacts {
	status: ClaimStatus;
	orgId: number | null;
	decidedByMembershipId: number | null;
}

/** Who is looking, as computed live for this request. */
export interface ClaimViewer {
	isClaimant: boolean;
	isPoolReviewer: boolean;
	/** The viewer's membership in `claim.orgId`; null when none, or when the claim has no organization. */
	owner: MemberAccess | null;
}

export interface ClaimCapabilities {
	/** null: the viewer may not see the claim at all (answer 404). */
	role: ClaimRole | null;
	canView: boolean;
	/** Owning-organization members only (never the pool). */
	canSeeClaimantEmail: boolean;
	/** The claimant (own details) and owning-organization members; the snapshot, once approved. */
	canSeePayout: boolean;
	canReadThread: boolean;
	canPostMessage: boolean;
	canWithdraw: boolean;
	canResubmit: boolean;
	/** Pool reviewers only: hide it for me. */
	canIgnore: boolean;
	/** Approve or request changes. From the pool this moves the claim into the reviewer's chosen organization. */
	canApprove: boolean;
	canRequestChanges: boolean;
	canDecline: boolean;
	/** Reject after approval, while nothing is allocated to the claim purpose. */
	canReject: boolean;
	/** The approver (still an active member) or a DocumentTransactions member of the owning organization. */
	canAttachProof: boolean;
	/** Org-side: re-snapshot the claimant's current payout details before payment. */
	canRefreshPayout: boolean;
}

const NOTHING: ClaimCapabilities = {
	role: null,
	canView: false,
	canSeeClaimantEmail: false,
	canSeePayout: false,
	canReadThread: false,
	canPostMessage: false,
	canWithdraw: false,
	canResubmit: false,
	canIgnore: false,
	canApprove: false,
	canRequestChanges: false,
	canDecline: false,
	canReject: false,
	canAttachProof: false,
	canRefreshPayout: false
};

const isClosed = (status: ClaimStatus) => CLOSED_CLAIM_STATUSES.includes(status);

export function claimCapabilities(claim: ClaimFacts, viewer: ClaimViewer): ClaimCapabilities {
	const open = claim.status === 'waiting' || claim.status === 'changes_requested';
	if (viewer.isClaimant) {
		// The claimant is only ever the claimant: no organization-side power, even as a member.
		const owned = claim.orgId !== null;
		return {
			...NOTHING,
			role: 'claimant',
			canView: true,
			canSeePayout: true,
			canReadThread: owned,
			canPostMessage: owned && !isClosed(claim.status),
			canWithdraw: open,
			canResubmit: claim.status === 'changes_requested'
		};
	}
	if (claim.orgId !== null) {
		const owner = viewer.owner;
		if (!owner || owner.orgId !== claim.orgId || !owner.permissions.has('ViewTransactions')) return NOTHING;
		const approve = owner.permissions.has('ApproveTransactions');
		return {
			...NOTHING,
			role: 'owner',
			canView: true,
			canSeeClaimantEmail: true,
			canSeePayout: true,
			canReadThread: true,
			canPostMessage: !isClosed(claim.status),
			canApprove: approve && claim.status === 'waiting',
			canRequestChanges: approve && claim.status === 'waiting',
			canDecline: approve && open,
			canReject: approve && claim.status === 'approved',
			canAttachProof: claim.status === 'approved' && (owner.permissions.has('DocumentTransactions') || claim.decidedByMembershipId === owner.membershipId),
			canRefreshPayout: approve && claim.status === 'approved'
		};
	}
	// In the pool: only a waiting claim, only to reviewers, and only the redacted projection.
	if (claim.status === 'waiting' && viewer.isPoolReviewer) {
		return { ...NOTHING, role: 'pool_reviewer', canView: true, canIgnore: true, canApprove: true, canRequestChanges: true, canDecline: true };
	}
	return NOTHING;
}

/** Live viewer for one claim: two small queries (the pool check only when the claim has no organization). */
export async function claimViewer(db: D1Database, userId: string, claim: Pick<ClaimRow, 'claimant_user_id' | 'org_id'>): Promise<ClaimViewer> {
	const isClaimant = claim.claimant_user_id === userId;
	if (isClaimant) return { isClaimant, isPoolReviewer: false, owner: null };
	if (claim.org_id !== null) return { isClaimant, isPoolReviewer: false, owner: await memberAccess(db, userId, claim.org_id) };
	return { isClaimant, isPoolReviewer: await isPoolReviewer(db, userId), owner: null };
}

export const factsOf = (row: Pick<ClaimRow, 'status' | 'org_id' | 'decided_by_membership_id'>): ClaimFacts => ({
	status: row.status,
	orgId: row.org_id,
	decidedByMembershipId: row.decided_by_membership_id
});

/** Capabilities of `userId` on a claim row, computed live. */
export async function claimCapabilitiesFor(db: D1Database, userId: string, claim: ClaimRow): Promise<ClaimCapabilities> {
	return claimCapabilities(factsOf(claim), await claimViewer(db, userId, claim));
}

/** A claim the user may see, with what they may do; null when they may not (uniform 404). */
export async function accessibleClaim(db: D1Database, userId: string, claimId: number): Promise<{ claim: ClaimRow; capabilities: ClaimCapabilities } | null> {
	const claim = await qOne<ClaimRow>(db, 'SELECT * FROM claims WHERE id = ?1', [claimId]);
	if (!claim) return null;
	const capabilities = await claimCapabilitiesFor(db, userId, claim);
	return capabilities.canView ? { claim, capabilities } : null;
}

/** SQL for "the claim row `c` is one this user (?1) may see": claimant, pool reviewer of a pooled waiting claim, or a ViewTransactions member of the owning organization. */
export const VISIBLE_CLAIM_SQL = `(c.claimant_user_id = ?1
 OR (c.org_id IS NULL AND c.status = 'waiting' AND EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id = rc.membership_id WHERE rm.user_id = ?1))
 OR (c.org_id IS NOT NULL AND EXISTS(SELECT 1 FROM memberships vm JOIN roles vr ON vr.id = vm.role_id AND vr.org_id = vm.org_id
   WHERE vm.user_id = ?1 AND vm.org_id = c.org_id AND vm.removed_at IS NULL AND vm.invited = 0
   AND EXISTS(SELECT 1 FROM json_each(vr.permissions) WHERE value = 'ViewTransactions')
   AND NOT EXISTS(SELECT 1 FROM json_each(vr.permissions) WHERE value = 'ExplainOwnActions'))))`;

/** The subset of `claimIds` the user may see: used so a duplicate warning never links a claim the viewer cannot open. */
export async function visibleClaimIds(db: D1Database, userId: string, claimIds: readonly number[]): Promise<number[]> {
	if (claimIds.length === 0) return [];
	const rows = await qAll<{ id: number }>(
		db,
		`SELECT c.id FROM claims c WHERE c.id IN (SELECT value FROM json_each(?2)) AND ${VISIBLE_CLAIM_SQL} ORDER BY c.id`,
		[userId, JSON.stringify(claimIds)]
	);
	return rows.map((row) => row.id);
}

/**
 * A claim file the user may open, or null (uniform 404). The claimant and owning-organization
 * members (ViewTransactions) get every file of the claim; pool reviewers only the live receipt
 * of a pooled waiting claim.
 */
export async function authorizeClaimFile(db: D1Database, userId: string, fileId: number): Promise<{ file: ClaimFileRow; claim: ClaimRow } | null> {
	const file = await qOne<ClaimFileRow>(db, 'SELECT * FROM claim_files WHERE id = ?1', [fileId]);
	if (!file) return null;
	const claim = await qOne<ClaimRow>(db, 'SELECT * FROM claims WHERE id = ?1', [file.claim_id]);
	if (!claim) return null;
	const capabilities = await claimCapabilitiesFor(db, userId, claim);
	if (!capabilities.canView) return null;
	if (capabilities.role === 'pool_reviewer' && (file.kind !== 'receipt' || file.superseded !== 0)) return null;
	return { file, claim };
}
