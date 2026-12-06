// One claim as `/reimburse/[id]` shows it (plan §3.3), shaped by who is asking:
//
//  * pool reviewer   only the redacted pool projection (`pool`), nothing else;
//  * claimant        their claim, files, thread, a history without reviewers' identities, their
//                    own payout details, and the owning organization's NAME once it owns the claim;
//  * owning member   the claim with the claimant's full email, bank snapshot ("rekening berubah"
//                    when the live profile differs), files, thread, history, the purpose.
//
// null means "not yours to see" (uniform 404).

import type { D1Database } from '#lib/d1.ts';
import { qAll, qOne } from '../db';
import { googlePicture } from '../profile';
import { claimViewer, claimCapabilities, factsOf, type ClaimCapabilities, type ClaimRole } from './access';
import { relatedClaimIds, duplicateFlags, type DuplicateFlags } from './dupes';
import {
	claimEventRecord,
	claimFileRecord,
	claimMessageRecord,
	claimPayoutSnapshot,
	claimRecord,
	emailDomain,
	payoutChanged,
	profilePayout,
	type ClaimEventRecord,
	type ClaimFileRecord,
	type ClaimMessageRecord,
	type ClaimPayoutRecord,
	type ClaimRecord
} from './records';
import type { ClaimEventRow, ClaimFileRow, ClaimMessageRow, ClaimRow, UserPayoutRow } from './rows';
import { CLAIM_LIST_COLUMNS, poolClaim, type OrgClaimant, type PoolClaim, type PoolRow } from './pool';

export interface ClaimDetail {
	role: ClaimRole;
	capabilities: ClaimCapabilities;
	/** Present for the claimant and the owning organization; null for a pool reviewer (use `pool`). */
	claim: ClaimRecord | null;
	/** Present only for a pool reviewer. */
	pool: PoolClaim | null;
	/** Owning-organization members only. */
	claimant: OrgClaimant | null;
	/** The claimant sees the name; members also get the slug for links. */
	org: { id: number; name: string; slug: string | null } | null;
	files: ClaimFileRecord[];
	messages: ClaimMessageRecord[];
	events: ClaimEventRecord[];
	/** The snapshot taken at approval (claimant: own details; owning members). */
	payout: ClaimPayoutRecord | null;
	/** Owning members only: the claimant's live profile, set only when it differs from the snapshot. */
	changedPayout: ClaimPayoutRecord | null;
	duplicates: DuplicateFlags & { relatedClaimIds: number[] };
	/** Owning members only. */
	purpose: { id: number; name: string } | null;
}

const NO_FLAGS = { sameReceipt: false, sameDetails: false, possibleDuplicate: false, relatedClaimIds: [] as number[] };

export async function claimDetail(db: D1Database, viewerUserId: string, claimId: number): Promise<ClaimDetail | null> {
	const claim = await qOne<ClaimRow>(db, 'SELECT * FROM claims WHERE id = ?1', [claimId]);
	if (!claim) return null;
	const viewer = await claimViewer(db, viewerUserId, claim);
	const capabilities = claimCapabilities(factsOf(claim), viewer);
	if (!capabilities.canView || capabilities.role === null) return null;
	const role = capabilities.role;

	if (role === 'pool_reviewer') {
		const row = await qOne<PoolRow>(
			db,
			`SELECT ${CLAIM_LIST_COLUMNS}, EXISTS(SELECT 1 FROM user_dismissals d WHERE d.user_id = ?2 AND d.key = 'claim:' || c.id) AS ignored
			 FROM claims c JOIN users u ON u.id = c.claimant_user_id WHERE c.id = ?1`,
			[claimId, viewerUserId]
		);
		const flags = await duplicateFlags(db, claimId);
		return {
			role,
			capabilities,
			claim: null,
			pool: row ? poolClaim(row, viewerUserId) : null,
			claimant: null,
			org: null,
			files: [],
			messages: [],
			events: [],
			payout: null,
			changedPayout: null,
			duplicates: { ...flags, relatedClaimIds: await relatedClaimIds(db, viewerUserId, claimId) },
			purpose: null
		};
	}

	const [fileRows, eventRows, messageRows, orgRow, claimantRow, purposeRow, flags, related] = await Promise.all([
		qAll<ClaimFileRow>(db, 'SELECT * FROM claim_files WHERE claim_id = ?1 ORDER BY id', [claimId]),
		qAll<ClaimEventRow & { actor_name: string | null }>(
			db,
			'SELECT e.*, u.name AS actor_name FROM claim_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.claim_id = ?1 ORDER BY e.id',
			[claimId]
		),
		capabilities.canReadThread
			? qAll<ClaimMessageRow & { author_name: string }>(
					db,
					'SELECT m.*, u.name AS author_name FROM claim_messages m JOIN users u ON u.id = m.author_user_id WHERE m.claim_id = ?1 ORDER BY m.id',
					[claimId]
				)
			: Promise.resolve([] as (ClaimMessageRow & { author_name: string })[]),
		claim.org_id === null ? Promise.resolve(null) : qOne<{ id: number; name: string; slug: string }>(db, 'SELECT id, name, slug FROM organizations WHERE id = ?1', [claim.org_id]),
		qOne<UserPayoutRow & { name: string; email: string; picture: string | null }>(
			db,
			'SELECT name, email, picture, payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at FROM users WHERE id = ?1',
			[claim.claimant_user_id]
		),
		claim.purpose_id === null || role !== 'owner' ? Promise.resolve(null) : qOne<{ id: number; name: string }>(db, 'SELECT id, name FROM purposes WHERE id = ?1', [claim.purpose_id]),
		duplicateFlags(db, claimId),
		relatedClaimIds(db, viewerUserId, claimId)
	]);

	const snapshot = capabilities.canSeePayout ? claimPayoutSnapshot(claim) : null;
	const live = claimantRow ? profilePayout(claimantRow) : null;
	let claimant: OrgClaimant | null = null;
	if (role === 'owner' && claimantRow) {
		const approved = await qOne<{ n: number }>(
			db,
			"SELECT COUNT(*) AS n FROM claims WHERE claimant_user_id = ?1 AND status IN ('approved','paid') AND id <> ?2",
			[claim.claimant_user_id, claimId]
		);
		claimant = {
			userId: claim.claimant_user_id,
			name: claimantRow.name,
			avatarUrl: claimantRow.picture === null ? null : googlePicture(claimantRow.picture),
			emailDomain: emailDomain(claimantRow.email),
			approvedClaimCount: approved?.n ?? 0,
			email: claimantRow.email
		};
	}
	// A claimant sees their own actions only; reviewers' identities and internal details stay with the organization.
	const events = eventRows.map((row) => {
		const record = claimEventRecord(row);
		if (role === 'owner') return record;
		const own = row.actor_user_id === viewerUserId;
		return { ...record, details: {}, actorUserId: own ? record.actorUserId : null, actorName: own ? record.actorName : null };
	});
	return {
		role,
		capabilities,
		claim: claimRecord(claim),
		pool: null,
		claimant,
		org: orgRow ? { id: orgRow.id, name: orgRow.name, slug: role === 'owner' ? orgRow.slug : null } : null,
		files: fileRows.map(claimFileRecord),
		messages: messageRows.map(claimMessageRecord),
		events,
		payout: snapshot,
		changedPayout: role === 'owner' && claim.status === 'approved' && payoutChanged(snapshot, live) ? live : null,
		duplicates: { ...(flags ?? NO_FLAGS), relatedClaimIds: related },
		purpose: purposeRow
	};
}
