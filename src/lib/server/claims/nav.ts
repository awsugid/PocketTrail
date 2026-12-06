// Shell navigation for reimbursement claims: whether the signed-in user reviews
// the pool, and how many pooled claims still wait for them. Chrome only; every
// claim page authorizes itself.

import type { D1Database } from '#lib/d1.ts';
import { isPoolReviewer } from './access';
import { poolClaimCount } from './pool';

export interface ClaimNav {
	/** May see the pool ("Reimburse masuk"). */
	reviewer: boolean;
	/** Waiting pooled claims the viewer has not ignored (never their own). */
	poolCount: number;
}

export async function claimNav(db: D1Database, userId: string): Promise<ClaimNav> {
	if (!(await isPoolReviewer(db, userId))) return { reviewer: false, poolCount: 0 };
	return { reviewer: true, poolCount: await poolClaimCount(db, userId) };
}

