// Notification email templates (assignment, mention, purpose, explanation
// request, weekly digest). Pure: they take the recipient, the organization and
// already-loaded facts, and return an SmtpMessage (subject, plain text, HTML)
// in the recipient's locale. Delivery, batching and the outbox live in
// notification_mail.ts; the branded shell and blocks in email_layout.ts.
//
// What leaves the app: assignment, digest and mention emails may carry each
// transaction's counterparty, signed IDR amount and statement date (people who
// receive them can see those transactions in the app). Comment and discussion
// text never leaves the app, and explanation requests (members who may only
// explain their own expenses) carry no financial details at all. Emails never
// carry invitation tokens.

import { counterpartyDisplay } from './ledger';
import type { SmtpMessage } from './smtp';
import {
	brandedEmailHtml, emailButtonHtml, emailDate, emailHeadingHtml, emailLeadHtml, emailLocale, emailText, escapeHtml,
	inlineLinkHtml, itemCardsHtml, moreLinkHtml, noteBoxHtml, sectionLabelHtml, strongHtml, summaryHtml,
	type ChipTone, type EmailFooter, type EmailItem
} from './email_layout';
import { fmtMoney } from '#lib/money.ts';
import type { Locale } from '#lib/i18n.ts';
import * as m from '#lib/paraglide/messages.js';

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
/** Notifications section of the profile page (notification_prefs.ts). */
const settingsUrl = (baseUrl: string) => `${baseUrl}/account#notifications`;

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

function footerFor(org: OrgRef, baseUrl: string, locale: Locale, reasonText: string, fallbackUrl?: string): EmailFooter {
	return {
		reasonText,
		links: [
			{ label: m.email_footer_settings({}, { locale }), url: settingsUrl(baseUrl) },
			{ label: m.email_footer_open_org({ org: org.name }, { locale }), url: orgPath(baseUrl, org.slug) }
		],
		fallbackUrl
	};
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

function moreLabel(count: number, locale: Locale): string {
	return m.email_list_more({ count }, { locale });
}

function itemText(index: number, item: EmailItem): string {
	const facts = [item.title, item.amountLabel, item.dateLabel, item.chip?.label].filter(Boolean).join(' · ');
	return `${index + 1}. ${facts}\n   ${item.url}`;
}

interface Composed {
	subject: string;
	preheader: string;
	heading: string;
	/** Lead sentence: plain for text, escaped HTML for the body. */
	lead: string;
	leadHtml: string;
	/** HTML placed between the lead and the button (summary). */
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
	const cards: EmailItem[] = items.slice(0, ASSIGNMENT_LIST_CAP).map((item) => ({
		url: txnUrl(baseUrl, org.slug, item.txnId),
		title: counterpartyName(item.counterparty, locale),
		amountLabel: fmtMoney(item.amountMinor),
		dateLabel: emailDate(item.date, locale),
		actionLabel: m.email_item_open({}, { locale })
	}));
	const more = count - cards.length;
	const work = workUrl(baseUrl, org.slug);
	const button = one
		? { url: cards[0]!.url, label: m.email_assignment_button_one({}, { locale }) }
		: { url: work, label: m.email_button_document({}, { locale }) };
	const totalLabel = fmtMoney(items.reduce((sum, item) => sum + Math.abs(item.amountMinor), 0));
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name, count };
	const leadRender = (p: typeof params) => (one ? m.email_assignment_lead_one(p, { locale }) : m.email_assignment_lead_other(p, { locale }));
	return compose(org, recipient, locale, {
		subject: one ? m.email_assignment_subject_one({ org: org.name }, { locale }) : m.email_assignment_subject_other(params, { locale }),
		preheader: one
			? m.email_assignment_preheader_one({ counterparty: cards[0]!.title, amount: cards[0]!.amountLabel! }, { locale })
			: m.email_assignment_preheader_other({ total: totalLabel, count }, { locale }),
		heading: one ? m.email_assignment_heading_one({}, { locale }) : m.email_assignment_heading_other({ count }, { locale }),
		lead: leadRender(params),
		leadHtml: rich(leadRender, params, ['org']),
		button,
		afterButtonHtml: `${sectionLabelHtml(m.email_list_assigned({}, { locale }))}
${itemCardsHtml(cards)}
${more > 0 ? moreLinkHtml(work, moreLabel(more, locale)) : ''}
${note.html}`,
		textBlocks: [
			cards.map((card, index) => itemText(index, card)).join('\n'),
			more > 0 ? `${moreLabel(more, locale)}: ${work}` : '',
			note.text
		],
		footer: footerFor(org, baseUrl, locale, m.email_assignment_footer_reason({ org: org.name }, { locale }), button.url)
	});
}

/** Facts about the transaction a mention is on, when the outbox row has them. */
export interface MentionContext {
	/** ISO `YYYY-MM-DD`. */
	date: string | null;
	counterparty: string | null;
	amountMinor: number | null;
}

/** One mention: the fact, the transaction it is on (counterparty, amount,
 * date when known) and the link. Never the comment text. */
export function mentionMessage(org: OrgRef, recipient: Recipient, txnId: number, baseUrl: string, context?: MentionContext): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = txnUrl(baseUrl, org.slug, txnId);
	const card: EmailItem | null = context && (context.counterparty || context.amountMinor !== null)
		? {
			url,
			title: counterpartyName(context.counterparty, locale),
			amountLabel: context.amountMinor !== null ? fmtMoney(context.amountMinor) : undefined,
			dateLabel: context.date ? emailDate(context.date, locale) : undefined
		}
		: null;
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name };
	return compose(org, recipient, locale, {
		subject: m.email_mention_subject(params, { locale }),
		preheader: m.email_mention_preheader(params, { locale }),
		heading: m.email_mention_heading({}, { locale }),
		lead: m.email_mention_lead(params, { locale }),
		leadHtml: rich((p) => m.email_mention_lead(p, { locale }), params, ['org']),
		beforeButtonHtml: card ? `${sectionLabelHtml(m.email_mention_context({}, { locale }))}\n${itemCardsHtml([card])}` : '',
		button: { url, label: m.email_mention_button({}, { locale }) },
		afterButtonHtml: note.html,
		textBlocks: [card ? `${m.email_mention_context({}, { locale })}\n${itemText(0, card).replace(/^1\. /, '')}` : '', note.text],
		footer: footerFor(org, baseUrl, locale, m.email_mention_footer_reason(params, { locale }), url)
	});
}

/** One purpose notice (new discussion message, or the purpose was assigned):
 * the fact and the link only. No amounts, notes or message text. */
export function purposeMessage(org: OrgRef, recipient: Recipient, purposeId: number, baseUrl: string, assigned: boolean): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = `${orgPath(baseUrl, org.slug)}/purposes/${purposeId}`;
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name };
	const lead = assigned ? (p: typeof params) => m.email_purpose_assigned_lead(p, { locale }) : (p: typeof params) => m.email_purpose_message_lead(p, { locale });
	return compose(org, recipient, locale, {
		subject: assigned ? m.email_purpose_assigned_subject(params, { locale }) : m.email_purpose_message_subject(params, { locale }),
		preheader: assigned ? m.email_purpose_assigned_preheader(params, { locale }) : m.email_mention_preheader(params, { locale }),
		heading: assigned ? m.email_purpose_assigned_heading({}, { locale }) : m.email_purpose_message_heading({}, { locale }),
		lead: lead(params),
		leadHtml: rich(lead, params, ['org']),
		button: { url, label: assigned ? m.email_purpose_assigned_button({}, { locale }) : m.email_purpose_message_button({}, { locale }) },
		afterButtonHtml: note.html,
		textBlocks: [note.text],
		footer: footerFor(org, baseUrl, locale, assigned
			? m.email_purpose_assigned_footer_reason(params, { locale })
			: m.email_purpose_message_footer_reason(params, { locale }), url)
	});
}

/** Explanation request for members who may only explain their own expenses:
 * one link to My work, no amounts, counterparties or transaction links. */
export function explainMessage(org: OrgRef, recipient: Recipient, baseUrl: string): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const url = workUrl(baseUrl, org.slug);
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name };
	return compose(org, recipient, locale, {
		subject: m.email_explain_subject(params, { locale }),
		preheader: m.email_explain_preheader({}, { locale }),
		heading: m.email_explain_heading({}, { locale }),
		lead: m.email_explain_lead(params, { locale }),
		leadHtml: rich((p) => m.email_explain_lead(p, { locale }), params, ['org']),
		button: { url, label: m.email_explain_button({}, { locale }) },
		afterButtonHtml: note.html,
		textBlocks: [note.text],
		footer: footerFor(org, baseUrl, locale, m.email_explain_footer_reason(params, { locale }), url)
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

/** Most urgent first: changes requested, then by reason, then the oldest
 * statement date, then the lowest id. */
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

/** The weekly digest: what is waiting (counts per reason, total value), one
 * button to My work, then the most urgent items as cards and "and N more". */
export function digestMessage(org: OrgRef, recipient: Recipient, items: readonly DigestEmailItem[], baseUrl: string): SmtpMessage {
	const locale = emailLocale(recipient.locale);
	const sorted = sortDigestItems(items);
	const count = sorted.length;
	const one = count === 1;
	const work = workUrl(baseUrl, org.slug);
	const cards: EmailItem[] = sorted.slice(0, EMAIL_LIST_CAP).map((item) => ({
		url: txnUrl(baseUrl, org.slug, item.txnId),
		title: item.counterparty === null
			? m.email_item_transaction_fallback({ id: item.txnId }, { locale })
			: counterpartyName(item.counterparty, locale),
		amountLabel: item.amountMinor !== null ? fmtMoney(item.amountMinor) : undefined,
		dateLabel: item.date ? emailDate(item.date, locale) : undefined,
		chip: item.reason ? { label: reasonLabel(item.reason, locale), tone: REASON_TONE.get(item.reason)! } : undefined
	}));
	const more = count - cards.length;
	const reasonRows = DIGEST_REASONS
		.map(({ reason, tone }) => ({ chip: { label: reasonLabel(reason, locale), tone }, count: sorted.filter((item) => item.reason === reason).length }))
		.filter((row) => row.count > 0);
	const known = sorted.filter((item) => item.amountMinor !== null);
	const totalLabel = known.length > 0 ? fmtMoney(known.reduce((sum, item) => sum + Math.abs(item.amountMinor!), 0)) : undefined;
	const breakdown = reasonRows.map((row) => `${row.chip.label} ${row.count}`).join(' · ');
	const note = inviteNote(org, recipient, baseUrl, locale);
	const params = { org: org.name, count };
	const leadRender = (p: typeof params) => (one ? m.email_digest_lead_one(p, { locale }) : m.email_digest_lead_other(p, { locale }));
	const countLabel = one ? m.email_digest_count_label_one({}, { locale }) : m.email_digest_count_label_other({}, { locale });
	const totalTitle = m.email_digest_total_label({}, { locale });
	const button = { url: work, label: m.email_button_document({}, { locale }) };
	const summaryText = [
		`${m.email_digest_summary({}, { locale })}: ${count} ${countLabel}`,
		...reasonRows.map((row) => `- ${row.chip.label}: ${row.count}`),
		totalLabel ? `${totalTitle}: ${totalLabel}` : ''
	].filter(Boolean).join('\n');
	return compose(org, recipient, locale, {
		subject: one ? m.email_digest_subject_one({ org: org.name }, { locale }) : m.email_digest_subject_other(params, { locale }),
		preheader: totalLabel && breakdown
			? m.email_digest_preheader({ breakdown, total: totalLabel }, { locale })
			: leadRender(params),
		heading: m.email_digest_heading({}, { locale }),
		lead: leadRender(params),
		leadHtml: rich(leadRender, params, ['org']),
		beforeButtonHtml: summaryHtml({ count, countLabel, totalLabel: totalLabel ? totalTitle : undefined, totalValue: totalLabel, rows: reasonRows }),
		button,
		afterButtonHtml: cards.length > 0
			? `${sectionLabelHtml(m.email_list_urgent_first({}, { locale }))}
${itemCardsHtml(cards)}
${more > 0 ? moreLinkHtml(work, moreLabel(more, locale)) : ''}
${note.html}`
			: note.html,
		textBlocks: [
			summaryText,
			cards.length > 0 ? `${m.email_list_urgent_first({}, { locale })}\n${cards.map((card, index) => itemText(index, card)).join('\n')}` : '',
			more > 0 ? `${moreLabel(more, locale)}: ${work}` : '',
			note.text
		],
		footer: footerFor(org, baseUrl, locale, m.email_digest_footer_reason({ org: org.name }, { locale }), work)
	});
}
