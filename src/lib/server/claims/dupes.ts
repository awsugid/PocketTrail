// "Possible duplicate" (CONTEXT.md, plan §3.5). Computed on read, nothing stored:
//
//  * sameReceipt  another non-withdrawn claim's live receipt has the same SHA-256, any claimant;
//  * sameDetails  the same claimant has another non-withdrawn claim with the same amount and purchase date.
//
// It warns, never blocks. Pool reviewers learn "this receipt was claimed before"
// without the other claimant's name: related claim ids are only ever returned
// for claims the viewer may already open (`relatedClaimIds`).

import type { D1Database } from '#lib/d1.ts';
import { qAll, qOne } from '../db';
import { visibleClaimIds } from './access';

export interface DuplicateFlags {
	sameReceipt: boolean;
	sameDetails: boolean;
	possibleDuplicate: boolean;
}

export const flagsOf = (sameReceipt: boolean, sameDetails: boolean): DuplicateFlags => ({ sameReceipt, sameDetails, possibleDuplicate: sameReceipt || sameDetails });

/** SQL for "claim row `c` shares a live receipt with another non-withdrawn claim". */
export const SAME_RECEIPT_SQL = `EXISTS(SELECT 1 FROM claim_files f JOIN claim_files g ON g.sha256 = f.sha256 AND g.kind = 'receipt' AND g.superseded = 0 AND g.claim_id <> f.claim_id
 JOIN claims o ON o.id = g.claim_id AND o.status <> 'withdrawn'
 WHERE f.claim_id = c.id AND f.kind = 'receipt' AND f.superseded = 0)`;

/** SQL for "claim row `c` matches another non-withdrawn claim of the same claimant by amount and date". */
export const SAME_DETAILS_SQL = `EXISTS(SELECT 1 FROM claims o WHERE o.claimant_user_id = c.claimant_user_id AND o.amount_minor = c.amount_minor
 AND o.purchase_date = c.purchase_date AND o.id <> c.id AND o.status <> 'withdrawn')`;

export async function duplicateFlags(db: D1Database, claimId: number): Promise<DuplicateFlags> {
	const row = await qOne<{ same_receipt: number; same_details: number }>(
		db,
		`SELECT ${SAME_RECEIPT_SQL} AS same_receipt, ${SAME_DETAILS_SQL} AS same_details FROM claims c WHERE c.id = ?1`,
		[claimId]
	);
	return row ? flagsOf(row.same_receipt === 1, row.same_details === 1) : flagsOf(false, false);
}

/** What the claimant is about to submit, before the claim exists. */
export interface DuplicateProbe {
	claimantUserId: string;
	sha256: string;
	amountMinor: number;
	purchaseDate: string;
	/** A revision compares against everything except itself. */
	excludeClaimId?: number;
}

/** The warning shown after upload, before the final submit. */
export async function previewDuplicates(db: D1Database, probe: DuplicateProbe): Promise<DuplicateFlags> {
	const exclude = probe.excludeClaimId ?? 0;
	const row = await qOne<{ same_receipt: number; same_details: number }>(
		db,
		`SELECT
		 EXISTS(SELECT 1 FROM claim_files g JOIN claims o ON o.id = g.claim_id AND o.status <> 'withdrawn'
		        WHERE g.sha256 = ?1 AND g.kind = 'receipt' AND g.superseded = 0 AND g.claim_id <> ?4) AS same_receipt,
		 EXISTS(SELECT 1 FROM claims o WHERE o.claimant_user_id = ?2 AND o.amount_minor = ?3 AND o.purchase_date = ?5
		        AND o.status <> 'withdrawn' AND o.id <> ?4) AS same_details`,
		[probe.sha256, probe.claimantUserId, probe.amountMinor, exclude, probe.purchaseDate]
	);
	return flagsOf(row?.same_receipt === 1, row?.same_details === 1);
}

/** Ids of the claims that make `claimId` a possible duplicate, limited to claims `viewerUserId` may already open. */
export async function relatedClaimIds(db: D1Database, viewerUserId: string, claimId: number): Promise<number[]> {
	const rows = await qAll<{ id: number }>(
		db,
		`SELECT g.claim_id AS id FROM claim_files f JOIN claim_files g ON g.sha256 = f.sha256 AND g.kind = 'receipt' AND g.superseded = 0 AND g.claim_id <> f.claim_id
		 JOIN claims o ON o.id = g.claim_id AND o.status <> 'withdrawn'
		 WHERE f.claim_id = ?1 AND f.kind = 'receipt' AND f.superseded = 0
		 UNION
		 SELECT o.id FROM claims c JOIN claims o ON o.claimant_user_id = c.claimant_user_id AND o.amount_minor = c.amount_minor
		 AND o.purchase_date = c.purchase_date AND o.id <> c.id AND o.status <> 'withdrawn' WHERE c.id = ?1`,
		[claimId]
	);
	return visibleClaimIds(db, viewerUserId, rows.map((row) => row.id));
}
