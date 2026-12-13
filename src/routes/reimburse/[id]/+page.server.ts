// One claim, shaped by who is asking (claimDetail roles, plan §3.3):
//
//  * claimant      status and history, receipt, the owning organization's name once it
//                  owns the claim (ADR 0012 §6), the thread, withdraw ("Batalkan") while
//                  open, and the revise form on "Perlu revisi" (package F);
//  * owner         a ViewTransactions member of the owning organization: the claimant's
//                  email, the payout snapshot with "rekening berubah", the purpose, the
//                  thread, and (by capability) decide, mark paid, reject after approval;
//  * pool reviewer only the redacted pool projection with Setujui · Minta revisi · Tolak · Lewati.
//
// Anyone else gets the same 404 as a missing claim. Every action is re-authorized by
// the claim services in SQL.

import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import * as m from '#lib/paraglide/messages.js';
import { daysUntilClaimExpiry } from '#lib/claims.ts';
import { claimAmountInput, jakartaToday } from '#lib/claim_form.ts';
import { instantMs } from '#lib/fmt.ts';
import { bindings, requireLogin } from '#lib/server/auth.ts';
import { claimDetail, type ClaimDetail } from '#lib/server/claims/detail.ts';
import { postClaimMessageForm, resubmitClaimForm, shellUserOf, withdrawClaimForm } from '#lib/server/claims/claimant.ts';
import { reviewerOrgChoices } from '#lib/server/claims/pool.ts';
import {
	approveClaimForm,
	declineClaimForm,
	ignoreClaimForm,
	markPaidForm,
	refreshPayoutForm,
	rejectClaimForm,
	requestChangesForm
} from '#lib/server/claims/reviewer.ts';
import { turnstileConfig } from '#lib/server/claims/turnstile.ts';

const claimIdOf = (raw: string): number => {
	if (!/^\d{1,12}$/.test(raw)) throw error(404, m.claim_error_not_found());
	return Number(raw);
};

type Detail = ClaimDetail & { claim: NonNullable<ClaimDetail['claim']> };

function claimantData(detail: Detail, userId: string, now: number, turnstileSiteKey: string | null) {
	const { claim, capabilities } = detail;
	const receipts = detail.files.filter((file) => file.kind === 'receipt');
	return {
		view: 'claimant' as const,
		claim: {
			id: claim.id,
			status: claim.status,
			revision: claim.revision,
			amountMinor: claim.amountMinor,
			amountInput: claimAmountInput(claim.amountMinor),
			purchaseDate: claim.purchaseDate,
			description: claim.description,
			eventNote: claim.eventNote,
			decisionNote: claim.decisionNote,
			submittedAt: claim.submittedAt,
			paidAt: claim.paidAt,
			expiresInDays: daysUntilClaimExpiry({ expiresAtMs: claim.expiresAt === null ? null : instantMs(claim.expiresAt) }, now)
		},
		orgName: detail.org?.name ?? null,
		receipt: receipts.find((file) => !file.superseded) ?? null,
		oldReceipts: receipts.filter((file) => file.superseded),
		transferProofs: detail.files.filter((file) => file.kind === 'transfer_proof' && !file.superseded),
		events: detail.events.map((item) => ({ id: item.id, action: item.action, newStatus: item.newStatus, createdAt: item.createdAt, mine: item.actorUserId === userId })),
		messages: detail.messages.map((item) => ({ id: item.id, authorName: item.authorName, mine: item.authorUserId === userId, bodyMd: item.bodyMd, createdAt: item.createdAt })),
		payout: detail.payout,
		duplicates: { sameReceipt: detail.duplicates.sameReceipt, sameDetails: detail.duplicates.sameDetails },
		can: {
			withdraw: capabilities.canWithdraw,
			resubmit: capabilities.canResubmit,
			readThread: capabilities.canReadThread,
			postMessage: capabilities.canPostMessage
		},
		today: jakartaToday(now),
		turnstileSiteKey
	};
}

function ownerData(detail: Detail, userId: string, now: number) {
	const { claim, capabilities } = detail;
	const receipts = detail.files.filter((file) => file.kind === 'receipt');
	const org = detail.org!;
	return {
		view: 'owner' as const,
		claim: {
			id: claim.id,
			status: claim.status,
			revision: claim.revision,
			amountMinor: claim.amountMinor,
			purchaseDate: claim.purchaseDate,
			description: claim.description,
			eventNote: claim.eventNote,
			decisionNote: claim.decisionNote,
			submittedAt: claim.submittedAt,
			resubmittedAt: claim.resubmittedAt,
			decidedAt: claim.decidedAt,
			paidAt: claim.paidAt,
			expiresInDays: daysUntilClaimExpiry({ expiresAtMs: claim.expiresAt === null ? null : instantMs(claim.expiresAt) }, now)
		},
		org: { id: org.id, name: org.name, slug: org.slug ?? '' },
		claimant: detail.claimant,
		receipt: receipts.find((file) => !file.superseded) ?? null,
		oldReceipts: receipts.filter((file) => file.superseded),
		transferProofs: detail.files.filter((file) => file.kind === 'transfer_proof' && !file.superseded),
		events: detail.events.map((item) => ({ id: item.id, action: item.action, actorName: item.actorName, createdAt: item.createdAt })),
		messages: detail.messages.map((item) => ({ id: item.id, authorName: item.authorName, mine: item.authorUserId === userId, fromClaimant: item.authorUserId === claim.claimantUserId, bodyMd: item.bodyMd, createdAt: item.createdAt })),
		payout: detail.payout,
		changedPayout: detail.changedPayout,
		duplicates: detail.duplicates,
		purpose: detail.purpose ? { ...detail.purpose, url: `/org/${org.slug}/purposes/${detail.purpose.id}` } : null,
		can: {
			approve: capabilities.canApprove,
			requestChanges: capabilities.canRequestChanges,
			decline: capabilities.canDecline,
			reject: capabilities.canReject,
			attachProof: capabilities.canAttachProof,
			refreshPayout: capabilities.canRefreshPayout,
			readThread: capabilities.canReadThread,
			postMessage: capabilities.canPostMessage
		}
	};
}

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const detail = await claimDetail(login.db, login.user.id, claimIdOf(event.params.id));
	if (!detail) throw error(404, m.claim_error_not_found());
	const now = Date.now();
	const shell = { user: shellUserOf(login), csrfToken: login.session.csrf };
	if (detail.role === 'pool_reviewer') {
		if (!detail.pool) throw error(404, m.claim_error_not_found());
		return {
			...shell,
			view: 'pool' as const,
			claim: detail.pool,
			relatedClaimIds: detail.duplicates.relatedClaimIds,
			orgs: (await reviewerOrgChoices(login.db, login.user.id)).map((org) => ({ id: org.id, name: org.name })),
			expiresInDays: daysUntilClaimExpiry({ expiresAtMs: detail.pool.expiresAt === null ? null : instantMs(detail.pool.expiresAt) }, now)
		};
	}
	if (!detail.claim) throw error(404, m.claim_error_not_found());
	const withClaim = detail as Detail;
	if (detail.role === 'owner') return { ...shell, ...ownerData(withClaim, login.user.id, now) };
	const turnstileSiteKey = detail.capabilities.canResubmit ? (turnstileConfig(bindings(event.platform))?.siteKey ?? null) : null;
	return { ...shell, ...claimantData(withClaim, login.user.id, now, turnstileSiteKey) };
};

const withLogin = <T>(handler: (event: Parameters<Actions[string]>[0], login: Awaited<ReturnType<typeof requireLogin>>, claimId: number) => Promise<T>) =>
	async (event: Parameters<Actions[string]>[0]) => handler(event, await requireLogin(event), claimIdOf(event.params.id!));

export const actions: Actions = {
	// The claimant (package F).
	resubmit: withLogin(resubmitClaimForm),
	withdraw: withLogin(withdrawClaimForm),
	// Claimant and owning-organization members: the service decides who may post.
	message: withLogin(postClaimMessageForm),
	// Pool reviewers and owning-organization approvers.
	approve: withLogin(approveClaimForm),
	changes: withLogin(requestChangesForm),
	decline: withLogin(declineClaimForm),
	reject: withLogin(rejectClaimForm),
	pay: withLogin(markPaidForm),
	refreshPayout: withLogin(refreshPayoutForm),
	ignore: withLogin(async (event, login, claimId) => {
		const result = await ignoreClaimForm(event, login, claimId, true);
		// Without JavaScript the pool's "Lewati" button lands back on the pool.
		if (event.url.searchParams.has('kembali') && !('status' in result)) throw redirect(303, '/reimburse/masuk');
		return result;
	}),
	unignore: withLogin(async (event, login, claimId) => {
		const result = await ignoreClaimForm(event, login, claimId, false);
		if (event.url.searchParams.has('kembali') && !('status' in result)) throw redirect(303, '/reimburse/masuk?dilewati=1');
		return result;
	})
};
