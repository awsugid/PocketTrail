// Transactional email templates for reimbursement claims (plan §3.7, ADR 0012).
// Pure: no D1, no SMTP. Built on the shared branded shell in email_layout.ts so
// claim emails match the digest, mention and invitation templates in light and
// Gmail dark mode, in casual Indonesian by default or English per user.
//
// Privacy:
// - Claim amounts, purchase dates, descriptions and claimant names ARE shown
//   (product decision 2026-12-06).
// - Payout bank account details, claimant email addresses and thread message
//   text NEVER appear in any claim email.
// - Pool-stage emails (org === null) never name an organization (ADR 0009).

import type { ClaimOutboxKind, ClaimStatus } from '#lib/claims.ts';
import type { Locale } from '#lib/i18n.ts';
import { fmtMoney } from '#lib/money.ts';
import * as m from '#lib/paraglide/messages.js';
import {
	brandedEmailHtml,
	emailButtonHtml,
	emailDate,
	emailHeadingHtml,
	emailLeadHtml,
	emailLocale,
	emailText,
	escapeHtml,
	itemCardsHtml,
	preferencesUrl,
	sectionLabelHtml,
	strongHtml,
	type ChipTone,
	type EmailFooter,
	type EmailItem
} from '../email_layout';
import type { ClaimAudience } from '../notification_prefs';
import type { SmtpMessage } from '../smtp';

export interface ClaimEmailOrg {
	name: string;
	slug: string;
	logoUrl?: string;
}

export interface ClaimEmailRecipient {
	email: string;
	name: string;
	locale?: Locale;
}

export interface ClaimEmailFacts {
	id: number;
	status: ClaimStatus;
	/** Positive integer minor units (100 minor = Rp 1). */
	amountMinor: number;
	/** YYYY-MM-DD (Asia/Jakarta). */
	purchaseDate: string;
	description: string;
	/** Display name of the claimant (never their email or bank account). */
	claimantName: string;
}

export interface ClaimEmailInput {
	kind: ClaimOutboxKind;
	audience: ClaimAudience;
	claim: ClaimEmailFacts;
	/** Present for org-stage email; null for pool-stage email (ADR 0009). */
	org: ClaimEmailOrg | null;
	recipient: ClaimEmailRecipient;
	baseUrl: string;
}

const MARK = '\u0001';
const clip = (text: string, max: number): string => {
	const chars = Array.from(text.replace(/\s+/g, ' ').trim());
	return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
};

function rich<P extends Record<string, string | number>>(render: (params: P) => string, params: P, bold: ReadonlyArray<keyof P>): string {
	const marked = { ...params } as Record<string, string | number>;
	for (const key of bold) marked[key as string] = `${MARK}${String(key)}${MARK}`;
	let html = escapeHtml(render(marked as P));
	for (const key of bold) html = html.replaceAll(`${MARK}${String(key)}${MARK}`, strongHtml(String(params[key])));
	return html;
}

function statusChip(status: ClaimStatus, locale: Locale): { label: string; tone: ChipTone } {
	switch (status) {
		case 'waiting': return { label: m.claim_status_waiting({}, { locale }), tone: 'attention' };
		case 'changes_requested': return { label: m.claim_status_changes_requested({}, { locale }), tone: 'danger' };
		case 'approved': return { label: m.claim_status_approved({}, { locale }), tone: 'info' };
		case 'paid': return { label: m.claim_status_paid({}, { locale }), tone: 'info' };
		case 'declined': return { label: m.claim_status_declined({}, { locale }), tone: 'danger' };
		case 'expired': return { label: m.claim_status_expired({}, { locale }), tone: 'neutral' };
		case 'withdrawn': return { label: m.claim_status_withdrawn({}, { locale }), tone: 'neutral' };
	}
}

export const claimUrl = (baseUrl: string, claimId: number): string => `${baseUrl}/reimburse/${claimId}`;
export const poolUrl = (baseUrl: string): string => `${baseUrl}/reimburse/masuk`;

function claimCard(claim: ClaimEmailFacts, url: string, locale: Locale, chipStatus: ClaimStatus): EmailItem {
	return {
		url,
		title: clip(claim.description, 120),
		amountLabel: fmtMoney(claim.amountMinor),
		dateLabel: emailDate(claim.purchaseDate, locale),
		chip: statusChip(chipStatus, locale),
		actionLabel: m.email_item_open({}, { locale })
	};
}

function cardText(label: string, item: EmailItem): string {
	const facts = [item.title, item.amountLabel, item.dateLabel, item.chip?.label].filter(Boolean).join(' · ');
	return `${label}\n${facts}\n${item.url}`;
}

function footerFor(baseUrl: string, locale: Locale, reasonText: string, fallbackUrl: string): EmailFooter {
	return {
		reasonText,
		links: [{ label: m.email_footer_settings({}, { locale }), url: preferencesUrl(baseUrl) }],
		fallbackUrl
	};
}

interface Spec {
	subject: string;
	preheader: string;
	heading: string;
	lead: string;
	leadHtml: string;
	buttonLabel: string;
	url: string;
	chipStatus: ClaimStatus;
	footerReason: string;
}

function buildSpec(input: ClaimEmailInput, locale: Locale): Spec {
	const { kind, audience, claim, org, baseUrl } = input;
	const amount = fmtMoney(claim.amountMinor);
	const description = clip(claim.description, 80);
	const claimant = claim.claimantName.trim();
	const orgName = org?.name ?? '';
	const detailLink = claimUrl(baseUrl, claim.id);

	if (kind === 'claim_submitted' && audience === 'pool_reviewer') {
		const url = poolUrl(baseUrl);
		const params = { claimant, amount };
		return {
			subject: m.email_claim_pool_subject(params, { locale }),
			preheader: m.email_claim_pool_preheader({ claimant, description, amount }, { locale }),
			heading: m.email_claim_pool_heading({}, { locale }),
			lead: m.email_claim_pool_lead(params, { locale }),
			leadHtml: rich((p) => m.email_claim_pool_lead(p, { locale }), params, ['claimant', 'amount']),
			buttonLabel: m.email_claim_pool_button({}, { locale }),
			url,
			chipStatus: 'waiting',
			footerReason: m.email_claim_pool_footer_reason({}, { locale })
		};
	}

	if (kind === 'claim_submitted' && audience === 'org_approver') {
		const params = { claimant, amount, org: orgName };
		return {
			subject: m.email_claim_resubmitted_subject({ amount, org: orgName }, { locale }),
			preheader: m.email_claim_resubmitted_preheader({ claimant, description, amount }, { locale }),
			heading: m.email_claim_resubmitted_heading({ claimant }, { locale }),
			lead: m.email_claim_resubmitted_lead({ claimant, org: orgName }, { locale }),
			leadHtml: rich((p) => m.email_claim_resubmitted_lead(p, { locale }), params, ['claimant', 'org']),
			buttonLabel: m.email_claim_resubmitted_button({}, { locale }),
			url: detailLink,
			chipStatus: 'waiting',
			footerReason: m.email_claim_resubmitted_footer_reason({ org: orgName }, { locale })
		};
	}

	if (kind === 'claim_paid') {
		const params = { org: orgName, amount };
		return {
			subject: m.email_claim_paid_subject({ org: orgName }, { locale }),
			preheader: m.email_claim_paid_preheader({ org: orgName, amount, description }, { locale }),
			heading: m.email_claim_paid_heading({}, { locale }),
			lead: m.email_claim_paid_lead(params, { locale }),
			leadHtml: rich((p) => m.email_claim_paid_lead(p, { locale }), params, ['org', 'amount']),
			buttonLabel: m.email_claim_button_open({}, { locale }),
			url: detailLink,
			chipStatus: 'paid',
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	if (kind === 'claim_reminder') {
		const params = { org: orgName };
		return {
			subject: m.email_claim_reminder_subject(params, { locale }),
			preheader: m.email_claim_reminder_preheader({ description, amount }, { locale }),
			heading: m.email_claim_reminder_heading({}, { locale }),
			lead: m.email_claim_reminder_lead(params, { locale }),
			leadHtml: rich((p) => m.email_claim_reminder_lead(p, { locale }), params, ['org']),
			buttonLabel: m.email_claim_button_revise({}, { locale }),
			url: detailLink,
			chipStatus: 'changes_requested',
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	if (kind === 'claim_expired') {
		const hasOrg = orgName !== '';
		const params = { amount, org: orgName };
		return {
			subject: hasOrg ? m.email_claim_expired_subject_org({ org: orgName }, { locale }) : m.email_claim_expired_subject({}, { locale }),
			preheader: m.email_claim_expired_preheader({ description, amount }, { locale }),
			heading: m.email_claim_expired_heading({}, { locale }),
			lead: hasOrg ? m.email_claim_expired_lead_org(params, { locale }) : m.email_claim_expired_lead({ amount }, { locale }),
			leadHtml: hasOrg
				? rich((p) => m.email_claim_expired_lead_org(p, { locale }), params, ['amount', 'org'])
				: rich((p) => m.email_claim_expired_lead(p, { locale }), { amount }, ['amount']),
			buttonLabel: m.email_claim_button_open({}, { locale }),
			url: detailLink,
			chipStatus: 'expired',
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	if (kind === 'claim_message') {
		if (audience === 'org_approver') {
			const params = { claimant, org: orgName };
			return {
				subject: m.email_claim_message_org_subject(params, { locale }),
				preheader: m.email_claim_message_preheader({}, { locale }),
				heading: m.email_claim_message_org_heading({ claimant }, { locale }),
				lead: m.email_claim_message_org_lead(params, { locale }),
				leadHtml: rich((p) => m.email_claim_message_org_lead(p, { locale }), params, ['claimant', 'org']),
				buttonLabel: m.email_claim_button_reply({}, { locale }),
				url: detailLink,
				chipStatus: claim.status,
				footerReason: m.email_claim_footer_reason_org({ org: orgName }, { locale })
			};
		}
		const params = { org: orgName };
		return {
			subject: m.email_claim_message_claimant_subject(params, { locale }),
			preheader: m.email_claim_message_preheader({}, { locale }),
			heading: m.email_claim_message_claimant_heading({}, { locale }),
			lead: m.email_claim_message_claimant_lead(params, { locale }),
			leadHtml: rich((p) => m.email_claim_message_claimant_lead(p, { locale }), params, ['org']),
			buttonLabel: m.email_claim_button_reply({}, { locale }),
			url: detailLink,
			chipStatus: claim.status,
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	// `claim_decided` (approved / changes_requested / declined)
	if (claim.status === 'changes_requested') {
		const params = { org: orgName };
		return {
			subject: m.email_claim_changes_subject(params, { locale }),
			preheader: m.email_claim_changes_preheader({ org: orgName, description, amount }, { locale }),
			heading: m.email_claim_changes_heading({}, { locale }),
			lead: m.email_claim_changes_lead(params, { locale }),
			leadHtml: rich((p) => m.email_claim_changes_lead(p, { locale }), params, ['org']),
			buttonLabel: m.email_claim_button_revise({}, { locale }),
			url: detailLink,
			chipStatus: 'changes_requested',
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	if (claim.status === 'declined') {
		const hasOrg = orgName !== '';
		return {
			subject: hasOrg ? m.email_claim_declined_subject_org({ org: orgName }, { locale }) : m.email_claim_declined_subject({}, { locale }),
			preheader: m.email_claim_declined_preheader({}, { locale }),
			heading: m.email_claim_declined_heading({}, { locale }),
			lead: hasOrg ? m.email_claim_declined_lead_org({ org: orgName }, { locale }) : m.email_claim_declined_lead({}, { locale }),
			leadHtml: hasOrg
				? rich((p) => m.email_claim_declined_lead_org(p, { locale }), { org: orgName }, ['org'])
				: escapeHtml(m.email_claim_declined_lead({}, { locale })),
			buttonLabel: m.email_claim_button_open({}, { locale }),
			url: detailLink,
			chipStatus: 'declined',
			footerReason: m.email_claim_footer_reason_claimant({}, { locale })
		};
	}

	// Approved (or already marked paid before the approval row delivered)
	const params = { org: orgName, amount };
	return {
		subject: m.email_claim_approved_subject({ org: orgName }, { locale }),
		preheader: m.email_claim_approved_preheader({ org: orgName, description, amount }, { locale }),
		heading: m.email_claim_approved_heading({}, { locale }),
		lead: m.email_claim_approved_lead(params, { locale }),
		leadHtml: rich((p) => m.email_claim_approved_lead(p, { locale }), params, ['org', 'amount']),
		buttonLabel: m.email_claim_button_open({}, { locale }),
		url: detailLink,
		chipStatus: 'approved',
		footerReason: m.email_claim_footer_reason_claimant({}, { locale })
	};
}

/** Renders HTML and plain-text SMTP parts for one claim notification. */
export function claimEmailMessage(input: ClaimEmailInput): SmtpMessage {
	const locale = emailLocale(input.recipient.locale);
	const spec = buildSpec(input, locale);
	const card = claimCard(input.claim, spec.url, locale, spec.chipStatus);
	const cardLabel = m.email_claim_card_label({}, { locale });
	const footer = footerFor(input.baseUrl, locale, spec.footerReason, spec.url);
	const bodyHtml = `${emailHeadingHtml(spec.heading)}
${emailLeadHtml(spec.leadHtml)}
${sectionLabelHtml(cardLabel)}
${itemCardsHtml([card])}
${emailButtonHtml(spec.url, spec.buttonLabel)}`;
	return {
		to: input.recipient.email,
		subject: spec.subject,
		body: emailText({
			locale,
			orgName: input.org?.name,
			heading: spec.heading,
			lead: spec.lead,
			button: { url: spec.url, label: spec.buttonLabel },
			blocks: [cardText(cardLabel, card)],
			footer
		}),
		html: brandedEmailHtml({
			title: spec.subject,
			locale,
			preheader: spec.preheader,
			orgName: input.org?.name,
			orgLogoUrl: input.org?.logoUrl,
			bodyHtml,
			footer
		})
	};
}
