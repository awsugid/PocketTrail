// The organization's claim queue (plan §3.3): every claim this organization owns, by
// status, with the claimant's full email (owning-organization members may see it,
// ADR 0012 §3). ViewTransactions members only; deciding happens on /reimburse/[id].
// `?status=` picks the tab: waiting (resubmitted, to decide), approved (to transfer),
// changes_requested, paid, closed (declined / expired / withdrawn).

import type { PageServerLoad } from './$types';
import { CLAIM_STATUSES, type ClaimStatus } from '#lib/claims.ts';
import { requireOrg, txnShell } from '#lib/server/txns.ts';
import { isPoolReviewer } from '#lib/server/claims/access.ts';
import { listOrgClaims, poolClaimCount } from '#lib/server/claims/pool.ts';

const TABS = ['waiting', 'approved', 'changes_requested', 'paid', 'closed'] as const;
type Tab = (typeof TABS)[number];
const tabOf = (status: ClaimStatus): Tab => (status === 'declined' || status === 'expired' || status === 'withdrawn' ? 'closed' : status);

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const [claims, reviewer, poolCount] = await Promise.all([
		listOrgClaims(ctx.db, ctx.user.id, ctx.org.id, { statuses: CLAIM_STATUSES, limit: 500 }),
		isPoolReviewer(ctx.db, ctx.user.id),
		poolClaimCount(ctx.db, ctx.user.id)
	]);
	const counts = Object.fromEntries(TABS.map((tab) => [tab, 0])) as Record<Tab, number>;
	for (const item of claims) counts[tabOf(item.claim.status)] += 1;
	const asked = event.url.searchParams.get('status');
	const tab: Tab = TABS.find((item) => item === asked) ?? TABS.find((item) => counts[item] > 0) ?? 'waiting';
	const rows = claims
		.filter((item) => tabOf(item.claim.status) === tab)
		.map(({ claim, claimant, receipt, possibleDuplicate }) => ({
			id: claim.id,
			status: claim.status,
			amountMinor: claim.amountMinor,
			purchaseDate: claim.purchaseDate,
			description: claim.description,
			eventNote: claim.eventNote,
			resubmittedAt: claim.resubmittedAt,
			decidedAt: claim.decidedAt,
			paidAt: claim.paidAt,
			updatedAt: claim.updatedAt,
			purposeUrl: claim.purposeId === null ? null : `/org/${ctx.org.slug}/purposes/${claim.purposeId}`,
			claimant: { name: claimant.name, email: claimant.email, avatarUrl: claimant.avatarUrl },
			receipt,
			possibleDuplicate
		}));
	return {
		shell: await txnShell(ctx),
		tab,
		tabs: TABS.map((key) => ({ key, count: counts[key] })),
		claims: rows,
		toTransferMinor: claims.filter((item) => item.claim.status === 'approved').reduce((sum, item) => sum + item.claim.amountMinor, 0),
		pool: reviewer ? { count: poolCount } : null
	};
};
