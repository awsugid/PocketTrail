// Notification email templates (assignment, mention, purpose, explanation
// request, weekly digest). Pure: they take the recipient, the organization and
// already-loaded facts, and return an SmtpMessage (subject, plain text, HTML)
// in the recipient's locale. Delivery, batching and the outbox live in
// notification_mail.ts; the branded shell and blocks in email_layout.ts.
//
// What leaves the app: emails may carry each transaction's counterparty, signed
// IDR amount and statement date, a purpose's name and allocated amount, and the
// name of the member who wrote (product decision). Comment and discussion text
// never leaves the app, and emails never carry invitation tokens.

import { counterpartyDisplay } from './ledger';
import type { SmtpMessage } from './smtp';
import {
	brandedEmailHtml, emailButtonHtml, emailDate, emailHeadingHtml, emailLeadHtml, emailLocale, emailText, escapeHtml,
	inlineLinkHtml, itemCardsHtml, moreLinkHtml, noteBoxHtml, preferencesUrl, sectionLabelHtml, strongHtml, summaryHtml,
	type ChipTone, type EmailFooter, type EmailItem
} from './email_layout';
import { fmtMoney } from '#lib/money.ts';
import type { Locale } from '#lib/i18n.ts';
import * as m from '#lib/paraglide/messages.js';
import type { DigestClaimSummary } from './claims/notify';

/** Transactions shown as cards in one email; the rest is "and N more". */
export const EMAIL_LIST_CAP = 8;
/** Transactions listed in one batched assignment email. */
export const ASSIGNMENT_LIST_CAP = EMAIL_LIST_CAP;

export interface Recipient {
	email: string;
	name: string;
	/** Invited (not yet accepted) member: the email adds a sign-in note. */
	invited: boolean;
	/** The recipient's locale (users.language, default `id`). */
	locale?: Locale;
}

export interface OrgRef {
	name: string;
	slug: string;
	/** Uploaded organization logo (public URL) for the email header, if any. */
	logoUrl?: string;
}

export interface AssignmentItem {
	txnId: number;
	/** ISO `YYYY-MM-DD`. */
	date: string;
	counterparty: string;
	/** Signed minor units (100 = 1 IDR). */
	amountMinor: number;
}

/** Why a digest item still waits on the recipient. */
export type DigestReason = 'changes_requested' | 'needs_evidence' | 'needs_notes' | 'needs_details';

/** Display order (most urgent first) and chip tone per reason. */
export const DIGEST_REASONS: ReadonlyArray<{ reason: DigestReason; tone: ChipTone }> = [
	{ reason: 'changes_requested', tone: 'danger' },
	{ reason: 'needs_evidence', tone: 'attention' },
	{ reason: 'needs_notes', tone: 'info' },
	{ reason: 'needs_details', tone: 'neutral' }
];

/** One digest item as loaded at send time; facts are null when the
 * transaction could not be read (it then shows as "Transaction #id"). */
export interface DigestEmailItem {
	txnId: number;
	/** ISO `YYYY-MM-DD` statement date. */
	date: string | null;
	counterparty: string | null;
	/** Signed minor units (100 = 1 IDR). */
	amountMinor: number | null;
	reason: DigestReason | null;
}

// ------------------------------------------------------------------ helpers

const orgPath = (baseUrl: string, slug: string) => `${baseUrl}/org/${encodeURIComponent(slug)}`;
export const txnUrl = (baseUrl: string, slug: string, txnId: number) => `${orgPath(baseUrl, slug)}/transactions/${txnId}`;
/** My work for one organization: the recipient's needs-action list. */
const workUrl = (baseUrl: string, slug: string) => `${orgPath(baseUrl, slug)}/actions`;

const MARK = '\u0001';

/** Render a message to HTML with some parameters shown in bold: the message is
 * rendered with placeholder tokens, escaped as a whole, then the tokens are
 * swapped for escaped `<strong>` values, so word order stays the translator's. */
function rich<P extends Record<string, string | number>>(render: (params: P) => string, params: P, bold: ReadonlyArray<keyof P & string>): string {
	const tokenized = { ...params } as Record<string, string | number>;
	bold.forEach((key, index) => { tokenized[key] = `${MARK}${index}${MARK}`; });
	let html = escapeHtml(render(tokenized as P));
	bold.forEach((key, index) => { html = html.replace(`${MARK}${index}${MARK}`, strongHtml(String(params[key]))); });
	return html;
}

/** Footer of every opt-out-able email: why, one link to notification settings,
 * and the button's URL as the fallback line. */
function footerFor(baseUrl: string, locale: Locale, reasonText: string, fallbackUrl: string): EmailFooter {
	return { reasonText, links: [{ label: m.email_footer_settings({}, { locale }), url: preferencesUrl(baseUrl) }], fallbackUrl };
}

function inviteNote(org: OrgRef, recipient: Recipient, baseUrl: string, locale: Locale): { html: string; text: string } {
	if (!recipient.invited) return { html: '', text: '' };
	const login = `${baseUrl}/login`;
	const params = { org: org.name, email: recipient.email };
	const sentence = m.email_invited_note(params, { locale });
	const action = m.email_invited_sign_in({}, { locale });
	return {
		html: noteBoxHtml(`${rich((p) => m.email_invited_note(p, { locale }), params, ['org', 'email'])} ${inlineLinkHtml(login, action)}`),
		text: `${sentence}\n${action}: ${login}`
	};
}

function counterpartyName(counterparty: string | null | undefined, locale: Locale): string {
	return (counterparty ? counterpartyDisplay(counterparty).name.trim() : '') || m.email_item_unknown_counterparty({}, { locale });
}

/** The one card shape every email uses: title, amount, date, optional chip and
 * the same "Open ›" affordance; the whole card links to `url`. */
function card(locale: Locale, url: string, title: string, facts: { amountMinor?: number | null; date?: string | null; chip?: EmailItem['chip'] } = {}): EmailItem {
	return {
		url,
		title,
		amountLabel: facts.amountMinor !== null && facts.amountMinor !== undefined ? fmtMoney(facts.amountMinor) : undefined,
		dateLabel: facts.date ? emailDate(facts.date, locale) : undefined,
		chip: facts.chip,
		actionLabel: m.email_item_open({}, { locale })
	};
}

/** Money spent: the sum of expenses only (income is never added to a money total). */
function spendingMinor(amounts: ReadonlyArray<number | null>): number {
	return amounts.reduce<number>((sum, amount) => (amount !== null && amount < 0 ? sum - amount : sum), 0);
}

function moreLabel(count: number, locale: Locale): string {
	return m.email_list_more({ count }, { locale });
}

function itemText(index: number | null, item: EmailItem): string {
	const facts = [item.title, item.amountLabel, item.dateLabel, item.chip?.label].filter(Boolean).join(' · ');
	return `${index === null ? '' : `${index + 1}. `}${facts}\n${index === null ? '' : '   '}${item.url}`;
}

/** Cards (at most `cap`) plus "and N more" in both parts. */
function cardList(cards: readonly EmailItem[], total: number, moreUrl: string, locale: Locale, label?: string): { html: string; text: string } {
	const more = total - cards.length;
	return {
		html: `${label ? sectionLabelHtml(label) : ''}
${itemCardsHtml(cards)}
${more > 0 ? moreLinkHtml(moreUrl, moreLabel(more, locale)) : ''}`,
		text: [
			label ? `${label}\n` : '',
			cards.map((item, index) => itemText(cards.length === 1 && more === 0 ? null : index, item)).join('\n'),
			more > 0 ? `\n${moreLabel(more, locale)}: ${moreUrl}` : ''
		].join('')
	};
}

interface Composed {
	subject: string;
	preheader: string;
	heading: string;
	/** Lead sentence: plain for text, escaped HTML for the body. */
	lead: string;
	leadHtml: string;
	/** HTML placed between the lead and the button (summary, context card). */
	beforeButtonHtml?: string;
	button: { url: string; label: string };
	/** HTML placed after the button (lists, notes). */
	afterButtonHtml?: string;
	textBlocks: string[];
	footer: EmailFooter;
}

function compose(org: OrgRef, recipient: Recipient, locale: Locale, c: Composed): SmtpMessage {
	return {
		to: recipient.email,
		subject: c.subject,
		body: emailText({ locale, heading: c.heading, lead: c.lead, button: c.button, blocks: c.textBlocks, footer: c.footer, orgName: org.name }),
		html: brandedEmailHtml({
			title: c.subject,
			locale,
			preheader: c.preheader,
			orgName: org.name,
			orgLogoUrl: org.logoUrl,
			bodyHtml: `${emailHeadingHtml(c.heading)}
${emailLeadHtml(c.leadHtml)}
${c.beforeButtonHtml ?? ''}
${emailButtonHtml(c.button.url, c.button.label)}
${c.afterButtonHtml ?? ''}`,
			footer: c.footer
		})
	};
}

// --------------------------------------------------------------- templates

/** One email listing a recipient's newly assigned transactions as cards
 * (counterparty, signed amount, date), at most ASSIGNMENT_LIST_CAP, then
 * "and N more" linking to My work. */
export function assignmentMessage(org: OrgRef, recipient: Recipient, items: readonly AssignmentItem[], baseUrl: string): SmtpMessage {
	if (items.length === 0) throw new Error('No assignments to send.');
	const locale = emailLocale(recipient.locale);
	const count = items.length;
	const one = count === 1;
	const cards = items.slice(0, ASSIGNMENT_LIST_CAP).map((item) =>
		card(locale, txnUrl(baseUrl, org.slug, item.txnId), counterpartyName(item.counterparty, locale), { amountMinor: item.amountMinor, date: item.date }));
	const work = workUrl(baseUrl, org.slug);
	const button = one
		? { url: cards[0]!.url, label: m.email_assignment_button_one({}, { locale }) }
		: { url: work, label: m.email_button_document({}, { locale }) };
	const spent = spendingMinor(items.map((item) => item.amountMinor));
	const list = cardList(cards, count, work, locale, m.email_list_assigned({}, { locale }));
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name, count };
	const leadRender = (p: typeof params) => (one ? m.email_assignment_lead_one(p, { locale }) : m.email_assignment_lead_other(p, { locale }));
	return compose(org, recipient, locale, {
		subject: one ? m.email_assignment_subject_one({ org: org.name }, { locale }) : m.email_assignment_subject_other(params, { locale }),
		preheader: one
			? m.email_assignment_preheader_one({ counterparty: cards[0]!.title, amount: cards[0]!.amountLabel! }, { locale })
			: spent > 0 ? m.email_assignment_preheader_other({ total: fmtMoney(spent), count }, { locale }) : leadRender(params),
		heading: one ? m.email_assignment_heading_one({}, { locale }) : m.email_assignment_heading_other({ count }, { locale }),
		lead: leadRender(params),
		leadHtml: rich(leadRender, params, ['org']),
		button,
		afterButtonHtml: `${list.html}\n${note.html}`,
		textBlocks: [list.text, note.text],
		footer: footerFor(baseUrl, locale, m.email_assignment_footer_reason({ org: org.name }, { locale }), button.url)
	});
}

/** Facts about the transaction a mention is on, when the outbox row has them. */
export interface MentionContext {
	/** ISO `YYYY-MM-DD`. */
	date: string | null;
	counterparty: string | null;
	amountMinor: number | null;
	/** Display name of the member whose comment mentioned the recipient. */
	actorName?: string | null;
}

/** One mention: who mentioned the recipient (when known), the transaction it is
 * on (counterparty, amount, date) and the link. Never the comment text. */
export function mentionMessage(org: OrgRef, recipient: Recipient, txnId: number, baseUrl: string, context?: MentionContext): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = txnUrl(baseUrl, org.slug, txnId);
	const known = context && (context.counterparty || context.amountMinor !== null);
	const item = known ? card(locale, url, counterpartyName(context.counterparty, locale), { amountMinor: context.amountMinor, date: context.date }) : null;
	const actor = context?.actorName?.trim() || '';
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name, name: actor };
	const lead = (p: typeof params) => (actor ? m.email_mention_lead_named(p, { locale }) : m.email_mention_lead({ org: p.org }, { locale }));
	const context_label = m.email_mention_context({}, { locale });
	return compose(org, recipient, locale, {
		subject: actor ? m.email_mention_subject_named(params, { locale }) : m.email_mention_subject({ org: org.name }, { locale }),
		preheader: m.email_mention_preheader({ org: org.name }, { locale }),
		heading: actor ? m.email_mention_heading_named({ name: actor }, { locale }) : m.email_mention_heading({}, { locale }),
		lead: lead(params),
		leadHtml: rich(lead, params, actor ? ['name', 'org'] : ['org']),
		beforeButtonHtml: item ? `${sectionLabelHtml(context_label)}\n${itemCardsHtml([item])}` : '',
		button: { url, label: m.email_mention_button({}, { locale }) },
		afterButtonHtml: note.html,
		textBlocks: [item ? `${context_label}\n${itemText(null, item)}` : '', note.text],
		footer: footerFor(baseUrl, locale, m.email_mention_footer_reason({ org: org.name }, { locale }), url)
	});
}

/** Facts about a purpose, when the outbox row has them. */
export interface PurposeContext {
	name: string | null;
	/** Sum of the purpose's allocations (positive minor units). */
	allocatedMinor: number | null;
	/** Display name of the member who wrote the newest message (discussion notices). */
	actorName?: string | null;
}

/** One purpose notice (new discussion message, or the purpose was assigned):
 * who wrote and in which keperluan (when known), the purpose card (name and
 * allocated amount) and the link. Never the message text. */
export function purposeMessage(org: OrgRef, recipient: Recipient, purposeId: number, baseUrl: string, assigned: boolean, context?: PurposeContext): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = `${orgPath(baseUrl, org.slug)}/purposes/${purposeId}`;
	const note = inviteNote(org, recipient, baseUrl, locale);
	const purpose = context?.name?.trim() || '';
	const actor = assigned ? '' : context?.actorName?.trim() || '';
	const item = purpose ? card(locale, url, purpose, { amountMinor: context?.allocatedMinor ?? null }) : null;
	const cardHtml = item ? `${sectionLabelHtml(m.email_purpose_context({}, { locale }))}\n${itemCardsHtml([item])}` : '';
	const cardText = item ? `${m.email_purpose_context({}, { locale })}\n${itemText(null, item)}` : '';
	const footer = footerFor(baseUrl, locale, assigned
		? m.email_purpose_assigned_footer_reason({ org: org.name }, { locale })
		: m.email_purpose_message_footer_reason({ org: org.name }, { locale }), url);
	if (assigned) {
		const params = { org: org.name };
		return compose(org, recipient, locale, {
			subject: m.email_purpose_assigned_subject(params, { locale }),
			preheader: m.email_purpose_assigned_preheader(params, { locale }),
			heading: m.email_purpose_assigned_heading({}, { locale }),
			lead: m.email_purpose_assigned_lead(params, { locale }),
			leadHtml: rich((p) => m.email_purpose_assigned_lead(p, { locale }), params, ['org']),
			beforeButtonHtml: cardHtml,
			button: { url, label: m.email_purpose_assigned_button({}, { locale }) },
			afterButtonHtml: note.html,
			textBlocks: [cardText, note.text],
			footer
		});
	}
	const params = { org: org.name, name: actor, purpose };
	const heading = actor && purpose
		? m.email_purpose_message_heading_named({ name: actor, purpose }, { locale })
		: purpose ? m.email_purpose_message_heading_purpose({ purpose }, { locale }) : m.email_purpose_message_heading({}, { locale });
	const subject = actor && purpose
		? m.email_purpose_message_subject_named(params, { locale })
		: purpose ? m.email_purpose_message_subject_purpose({ purpose, org: org.name }, { locale }) : m.email_purpose_message_subject({ org: org.name }, { locale });
	const lead = (p: { org: string }) => (purpose ? m.email_purpose_message_lead_short(p, { locale }) : m.email_purpose_message_lead(p, { locale }));
	return compose(org, recipient, locale, {
		subject,
		preheader: m.email_mention_preheader({ org: org.name }, { locale }),
		heading,
		lead: lead({ org: org.name }),
		leadHtml: rich(lead, { org: org.name }, ['org']),
		beforeButtonHtml: cardHtml,
		button: { url, label: m.email_purpose_message_button({}, { locale }) },
		afterButtonHtml: note.html,
		textBlocks: [cardText, note.text],
		footer
	});
}

/** Explanation request for members who may only explain their own expenses:
 * the expenses as cards (counterparty, amount, date), every link to My work
 * (such members cannot open transaction pages). */
export function explainMessage(org: OrgRef, recipient: Recipient, baseUrl: string, items: readonly AssignmentItem[] = []): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = workUrl(baseUrl, org.slug);
	const note = inviteNote(org, recipient, baseUrl, locale);
	const cards = items.slice(0, EMAIL_LIST_CAP).map((item) =>
		card(locale, url, counterpartyName(item.counterparty, locale), { amountMinor: item.amountMinor, date: item.date || null }));
	const list = cards.length > 0 ? cardList(cards, items.length, url, locale, m.email_list_assigned({}, { locale })) : { html: '', text: '' };
	const params = { org: org.name };
	return compose(org, recipient, locale, {
		subject: m.email_explain_subject(params, { locale }),
		preheader: m.email_explain_preheader({}, { locale }),
		heading: m.email_explain_heading({}, { locale }),
		lead: m.email_explain_lead(params, { locale }),
		leadHtml: rich((p) => m.email_explain_lead(p, { locale }), params, ['org']),
		button: { url, label: m.email_explain_button({}, { locale }) },
		afterButtonHtml: `${list.html}\n${note.html}`,
		textBlocks: [list.text, note.text],
		footer: footerFor(baseUrl, locale, m.email_explain_footer_reason(params, { locale }), url)
	});
}

const REASON_ORDER = new Map(DIGEST_REASONS.map((entry, index) => [entry.reason, index]));
const REASON_TONE = new Map(DIGEST_REASONS.map((entry) => [entry.reason, entry.tone]));

function reasonLabel(reason: DigestReason, locale: Locale): string {
	switch (reason) {
		case 'changes_requested': return m.email_reason_changes_requested({}, { locale });
		case 'needs_evidence': return m.email_reason_needs_evidence({}, { locale });
		case 'needs_notes': return m.email_reason_needs_notes({}, { locale });
		case 'needs_details': return m.email_reason_needs_details({}, { locale });
	}
}

/** Most urgent first: changes requested, then the oldest statement date, then
 * by reason, then the lowest id. */
export function sortDigestItems(items: readonly DigestEmailItem[]): DigestEmailItem[] {
	const rank = (item: DigestEmailItem) => (item.reason ? REASON_ORDER.get(item.reason)! : DIGEST_REASONS.length);
	return [...items].sort((a, b) => {
		const urgent = Number(b.reason === 'changes_requested') - Number(a.reason === 'changes_requested');
		if (urgent) return urgent;
		const date = (a.date ?? '9999').localeCompare(b.date ?? '9999');
		if (date) return date;
		return rank(a) - rank(b) || a.txnId - b.txnId;
	});
}

/** Digests this small skip the summary box (it would only repeat the cards). */
export const DIGEST_SUMMARY_MIN = 3;
const DIGEST_ORG_CLAIMS_CAP = 5;

function digestClaimsBlock(org: OrgRef, baseUrl: string, locale: Locale, claims?: DigestClaimSummary): { html: string; text: string; total: number } {
	if (!claims) return { html: '', text: '', total: 0 };
	const total = claims.poolCount + claims.orgClaims.length;
	if (total === 0) return { html: '', text: '', total: 0 };
	const cards: EmailItem[] = [];
	if (claims.poolCount > 0) {
		cards.push(card(locale, `${baseUrl}/reimburse/masuk`, m.email_digest_claims_pool_title({}, { locale }), {
			chip: { label: m.email_digest_claims_pool_waiting({ count: claims.poolCount }, { locale }), tone: 'attention' }
		}));
	}
	const orgSlice = claims.orgClaims.slice(0, DIGEST_ORG_CLAIMS_CAP);
	for (const claim of orgSlice) {
		cards.push(card(locale, `${baseUrl}/reimburse/${claim.id}`, claim.description, {
			amountMinor: claim.amountMinor,
			date: claim.purchaseDate,
			chip: { label: m.claim_status_waiting({}, { locale }), tone: 'attention' }
		}));
	}
	const extraOrg = claims.orgClaims.length - orgSlice.length;
	const queueUrl = `${orgPath(baseUrl, org.slug)}/reimburse`;
	const label = m.email_digest_claims_section({}, { locale });
	return {
		total,
		html: `${sectionLabelHtml(label)}
${itemCardsHtml(cards)}
${extraOrg > 0 ? moreLinkHtml(queueUrl, moreLabel(extraOrg, locale)) : ''}`,
		text: [
			`${label}\n`,
			cards.map((item, index) => itemText(cards.length === 1 && extraOrg === 0 ? null : index, item)).join('\n'),
			extraOrg > 0 ? `\n${moreLabel(extraOrg, locale)}: ${queueUrl}` : ''
		].join('')
	};
}

/** The weekly digest: for reviewers, waiting reimbursements come first (pool
 * summary on one organization's digest, plus owning-org claims), followed by
 * documentation-owed transactions (counts per reason, total spending), one
 * button to My work, then the most urgent items as cards and "and N more". */
export function digestMessage(org: OrgRef, recipient: Recipient, items: readonly DigestEmailItem[], baseUrl: string, claims?: DigestClaimSummary): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const sorted = sortDigestItems(items);
	const count = sorted.length;
	const claimBlock = digestClaimsBlock(org, baseUrl, locale, claims);
	const note = inviteNote(org, recipient, baseUrl, locale);

	// Reviewer owes zero transactions but has reimbursements waiting for review.
	if (count === 0 && claimBlock.total > 0) {
		const oneClaim = claimBlock.total === 1;
		const ctaUrl = claims!.poolCount > 0 ? `${baseUrl}/reimburse/masuk` : `${orgPath(baseUrl, org.slug)}/reimburse`;
		const button = { url: ctaUrl, label: m.email_digest_claims_only_button({}, { locale }) };
		const lead = oneClaim
			? m.email_digest_claims_only_lead_one({}, { locale })
			: m.email_digest_claims_only_lead_other({ count: claimBlock.total }, { locale });
		return compose(org, recipient, locale, {
			subject: oneClaim
				? m.email_digest_claims_only_subject_one({ org: org.name }, { locale })
				: m.email_digest_claims_only_subject_other({ count: claimBlock.total, org: org.name }, { locale }),
			preheader: lead,
			heading: m.email_digest_claims_only_heading({}, { locale }),
			lead,
			leadHtml: escapeHtml(lead),
			beforeButtonHtml: claimBlock.html,
			button,
			afterButtonHtml: note.html,
			textBlocks: [claimBlock.text, note.text],
			footer: footerFor(baseUrl, locale, m.email_digest_claims_only_footer({}, { locale }), ctaUrl)
		});
	}

	const one = count === 1;
	const work = workUrl(baseUrl, org.slug);
	const cards = sorted.slice(0, EMAIL_LIST_CAP).map((item) => card(locale, txnUrl(baseUrl, org.slug, item.txnId),
		item.counterparty === null ? m.email_item_transaction_fallback({ id: item.txnId }, { locale }) : counterpartyName(item.counterparty, locale),
		{ amountMinor: item.amountMinor, date: item.date, chip: item.reason ? { label: reasonLabel(item.reason, locale), tone: REASON_TONE.get(item.reason)! } : undefined }));
	const reasonRows = DIGEST_REASONS
		.map(({ reason, tone }) => ({ chip: { label: reasonLabel(reason, locale), tone }, count: sorted.filter((item) => item.reason === reason).length }))
		.filter((row) => row.count > 0);
	const spent = spendingMinor(sorted.map((item) => item.amountMinor));
	const totalLabel = spent > 0 ? fmtMoney(spent) : undefined;
	const breakdown = reasonRows.map((row) => `${row.chip.label} ${row.count}`).join(' · ');
	const params = { org: org.name, count };
	const leadRender = (p: typeof params) => (one ? m.email_digest_lead_one(p, { locale }) : m.email_digest_lead_other(p, { locale }));
	const countLabel = one ? m.email_digest_count_label_one({}, { locale }) : m.email_digest_count_label_other({}, { locale });
	const totalTitle = m.email_digest_total_label({}, { locale });
	const button = { url: work, label: m.email_button_document({}, { locale }) };
	const withSummary = count >= DIGEST_SUMMARY_MIN;
	const summaryText = withSummary ? [
		`${m.email_digest_summary({}, { locale })}: ${count} ${countLabel}`,
		...reasonRows.map((row) => `- ${row.chip.label}: ${row.count}`),
		totalLabel ? `${totalTitle}: ${totalLabel}` : ''
	].filter(Boolean).join('\n') : '';
	const txnListLabel = withSummary
		? m.email_list_urgent_first({}, { locale })
		: claimBlock.total > 0
			? m.email_list_transactions({}, { locale })
			: undefined;
	const list = cards.length > 0 ? cardList(cards, count, work, locale, txnListLabel) : { html: '', text: '' };
	const txnBefore = withSummary
		? summaryHtml({ count, countLabel, totalLabel: totalLabel ? totalTitle : undefined, totalValue: totalLabel, rows: reasonRows })
		: list.html;
	return compose(org, recipient, locale, {
		subject: one ? m.email_digest_subject_one({ org: org.name }, { locale }) : m.email_digest_subject_other(params, { locale }),
		preheader: totalLabel && breakdown
			? m.email_digest_preheader({ breakdown, total: totalLabel }, { locale })
			: breakdown || leadRender(params),
		heading: m.email_digest_heading({}, { locale }),
		lead: leadRender(params),
		leadHtml: rich(leadRender, params, ['org']),
		beforeButtonHtml: [claimBlock.html, txnBefore].filter(Boolean).join('\n'),
		button,
		afterButtonHtml: `${withSummary ? list.html : ''}\n${note.html}`,
		textBlocks: [claimBlock.text, ...(withSummary ? [summaryText, list.text, note.text] : [list.text, note.text])],
		footer: footerFor(baseUrl, locale, m.email_digest_footer_reason({ org: org.name }, { locale }), work)
	});
}
