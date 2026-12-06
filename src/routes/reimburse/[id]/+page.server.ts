// One claim, as its claimant sees it: status and history, receipt, the owning
// organization's name once it owns the claim (ADR 0012 §6), the thread with that
// organization, withdraw ("Batalkan") while open, and the revise form on
// "Perlu revisi". Anyone else gets the same 404 as a missing claim; the owning
// organization's view of this page is package G's.

import { error } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { daysUntilClaimExpiry } from '#lib/claims.ts';
import { claimAmountInput, jakartaToday } from '#lib/claim_form.ts';
import { instantMs } from '#lib/fmt.ts';
import { bindings, requireLogin } from '#lib/server/auth.ts';
import { claimDetail } from '#lib/server/claims/detail.ts';
import { postClaimMessageForm, resubmitClaimForm, shellUserOf, withdrawClaimForm } from '#lib/server/claims/claimant.ts';
import { turnstileConfig } from '#lib/server/claims/turnstile.ts';

const claimIdOf = (raw: string): number => {
	if (!/^\d{1,12}$/.test(raw)) throw error(404, 'Claim not found.');
	return Number(raw);
};

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const detail = await claimDetail(login.db, login.user.id, claimIdOf(event.params.id));
	if (!detail || detail.role !== 'claimant' || !detail.claim) throw error(404, 'Claim not found.');
	const { claim, capabilities } = detail;
	const receipts = detail.files.filter((file) => file.kind === 'receipt');
	const now = Date.now();
	return {
		user: shellUserOf(login),
		csrfToken: login.session.csrf,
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
		events: detail.events.map((item) => ({ id: item.id, action: item.action, newStatus: item.newStatus, createdAt: item.createdAt, mine: item.actorUserId === login.user.id })),
		messages: detail.messages.map((item) => ({ id: item.id, authorName: item.authorName, mine: item.authorUserId === login.user.id, bodyMd: item.bodyMd, createdAt: item.createdAt })),
		payout: detail.payout,
		duplicates: { sameReceipt: detail.duplicates.sameReceipt, sameDetails: detail.duplicates.sameDetails },
		can: {
			withdraw: capabilities.canWithdraw,
			resubmit: capabilities.canResubmit,
			readThread: capabilities.canReadThread,
			postMessage: capabilities.canPostMessage
		},
		today: jakartaToday(now),
		turnstileSiteKey: capabilities.canResubmit ? (turnstileConfig(bindings(event.platform))?.siteKey ?? null) : null
	};
};

export const actions: Actions = {
	resubmit: async (event) => resubmitClaimForm(event, await requireLogin(event), claimIdOf(event.params.id)),
	withdraw: async (event) => withdrawClaimForm(event, await requireLogin(event), claimIdOf(event.params.id)),
	message: async (event) => postClaimMessageForm(event, await requireLogin(event), claimIdOf(event.params.id))
};
