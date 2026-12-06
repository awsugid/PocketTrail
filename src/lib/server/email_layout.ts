// The one branded shell every PocketTrail email uses (invitations,
// assignments, mentions, purposes, digests, explanation requests), plus the
// small building blocks templates compose (heading, lead, button, item cards,
// reason chips, note box) and the matching plain-text helpers.
//
// Built for real mail clients:
// - inline styles and presentation tables (Outlook), 600px max, one column;
// - no remote fonts, scripts or tracking; the PocketTrail mark is a table
//   cell, so blocked images never leave a hole. The only image is an uploaded
//   organization logo (`orgLogoUrl`), otherwise an initials monogram;
// - solid backgrounds and dark-on-light pairs that stay readable when Gmail
//   (Android/iOS) force-inverts colors in dark mode, plus a
//   `prefers-color-scheme` block for clients that honor it (Apple Mail,
//   Outlook.com). No thin colored text: links are ink and underlined;
// - every link is a button, a card or a labeled footer link. A raw URL appears
//   only in the small fallback line at the very bottom.
//
// All copy comes from Paraglide messages (`email_*` keys) rendered with the
// recipient's locale, never the request's (the digest runs from cron).

import { initials } from '#lib/components/list/helpers.ts';
import { fmtDate, fmtTs } from '#lib/fmt.ts';
import { BASE_LOCALE, type Locale } from '#lib/i18n.ts';
import * as m from '#lib/paraglide/messages.js';

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]!);
}

/** Locales whose email templates are actually translated. `<html lang>` only
 * claims a language the text is really written in. */
const TRANSLATED_EMAIL_LOCALES: ReadonlySet<Locale> = new Set<Locale>(['en', 'id']);

/** The locale an email is written in: the recipient's, else the default `id`. */
export function emailLocale(locale: Locale | undefined): Locale {
	return locale && TRANSLATED_EMAIL_LOCALES.has(locale) ? locale : BASE_LOCALE;
}

/** The `lang` attribute for an email written for `locale`. */
export function emailLang(locale: Locale | undefined): Locale {
	return emailLocale(locale);
}

export const EMAIL_COLORS = {
	ink: '#18181b',
	paper: '#fafafa',
	text: '#18181b',
	secondary: '#52525b',
	border: '#e4e4e7',
	card: '#ffffff',
	page: '#f4f4f5',
	panel: '#f7f7f8',
	trail: '#b45309',
	trailOnInk: '#f0b36b',
	trailWash: '#fdecd3',
	attentionText: '#7c2d12',
	footerBg: '#f4f4f5'
} as const;

const c = EMAIL_COLORS;

/** System font stack: no web fonts are fetched. */
export const EMAIL_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Solid tone pairs for reason chips: dark text on a light wash, which Gmail's
 * dark-mode inversion turns into light text on a dark wash (never thin orange). */
export const CHIP_TONES = {
	danger: { bg: '#fde2e1', fg: '#8a1c1c' },
	attention: { bg: '#fdecd3', fg: '#7c2d12' },
	info: { bg: '#e2ebfb', fg: '#1e3a8a' },
	neutral: { bg: '#ececef', fg: '#3f3f46' }
} as const;
export type ChipTone = keyof typeof CHIP_TONES;

export interface EmailLink {
	label: string;
	url: string;
}

export interface EmailFooter {
	/** One plain sentence: why the recipient got this email. */
	reasonText: string;
	/** Labeled links (notification settings, the organization). */
	links?: readonly EmailLink[];
	/** The primary button's URL, repeated as a small plain fallback line. */
	fallbackUrl?: string;
}

export interface EmailShell {
	title: string;
	/** The recipient's locale (users.language, default `id`; see docs/i18n.md). */
	locale?: Locale;
	/** Inbox preview line (hidden in the body). */
	preheader: string;
	/** Organization the email is about; omitted for PocketTrail-only mail. */
	orgName?: string;
	/** Public URL of the organization's uploaded logo; renders an <img> in the
	 * header when set, otherwise the initials monogram. */
	orgLogoUrl?: string;
	/** Already-escaped HTML for the card body (inside a padded cell). */
	bodyHtml: string;
	/** Optional extra rows appended inside the card (already-escaped HTML <tr>s). */
	extraRowsHtml?: string;
	footer: EmailFooter;
}

/** Where the footer's notification link points: the Notifications section of
 * the profile page (notification_prefs.ts). Invitations carry no such link. */
export const preferencesUrl = (baseUrl: string): string => `${baseUrl}/account#notifications`;

const webUrl = (url: string) => /^https?:\/\//i.test(url);

function markHtml(size = 28): string {
	// Ink tile with the paper "P" and the amber trail dot beneath it.
	const font = Math.round(size * 0.54);
	const dot = size >= 24 ? 4 : 3;
	return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr><td class="pt-mark" width="${size}" height="${size}" align="center" valign="middle" bgcolor="${c.ink}" style="width:${size}px;height:${size}px;border-radius:${Math.round(size / 4)}px;background-color:${c.ink};font-size:${font}px;line-height:${font}px;font-weight:700;color:${c.paper};font-family:${EMAIL_FONT};text-align:center;">P<span style="display:block;margin:${size >= 24 ? 2 : 1}px auto 0;width:${dot}px;height:${dot}px;border-radius:2px;background-color:${c.trailOnInk};font-size:0;line-height:0;">&nbsp;</span></td></tr></table>`;
}

const BADGE = 32;

function orgBadgeHtml(orgName: string, orgLogoUrl?: string): string {
	if (orgLogoUrl && webUrl(orgLogoUrl)) {
		// White frame painted twice (bgcolor + gradient image): Gmail's dark-mode
		// inversion recolors the first but leaves background images alone, so a
		// transparent dark logo never lands on a dark card.
		return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr><td width="${BADGE}" height="${BADGE}" bgcolor="#ffffff" style="width:${BADGE}px;height:${BADGE}px;border-radius:8px;background-color:#ffffff;background-image:linear-gradient(#ffffff,#ffffff);border:1px solid ${c.border};"><img src="${escapeHtml(orgLogoUrl)}" width="${BADGE}" height="${BADGE}" alt="" style="display:block;width:${BADGE}px;height:${BADGE}px;border-radius:8px;border:0;"></td></tr></table>`;
	}
	return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr><td width="${BADGE}" height="${BADGE}" align="center" valign="middle" bgcolor="${c.trailWash}" style="width:${BADGE}px;height:${BADGE}px;border-radius:8px;background-color:${c.trailWash};font-size:12px;line-height:${BADGE}px;font-weight:700;color:${c.attentionText};font-family:${EMAIL_FONT};text-align:center;">${escapeHtml(initials(orgName))}</td></tr></table>`;
}

/** The header leads with the organization (logo or monogram + name on one
 * line, truncated with an ellipsis); PocketTrail signs off in the footer. */
function headerHtml(shell: EmailShell): string {
	const badge = shell.orgName ? orgBadgeHtml(shell.orgName, shell.orgLogoUrl) : markHtml(BADGE);
	const name = shell.orgName ?? 'PocketTrail';
	return `<tr><td class="pt-pad pt-rule" style="padding:18px 28px;border-bottom:1px solid ${c.border};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed;"><tr>
<td width="${BADGE + 12}" style="width:${BADGE + 12}px;">${badge}</td>
<td class="pt-text" style="color:${c.text};"><div class="pt-org" style="font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.2px;color:${c.text};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(name)}</div></td>
</tr></table>
</td></tr>`;
}

const DARK_CSS = `
:root{color-scheme:light dark;supported-color-schemes:light dark;}
@media (max-width:480px){
.pt-outer{padding:12px 8px !important;}
.pt-pad{padding-left:20px !important;padding-right:20px !important;}
.pt-btn{width:100% !important;}
.pt-btn a{display:block !important;}
.pt-h1{font-size:22px !important;line-height:29px !important;}
}
@media (prefers-color-scheme:dark){
.pt-page{background-color:#0f0f11 !important;}
.pt-card{background-color:#18181b !important;border-color:#2f2f35 !important;}
.pt-panel{background-color:#222226 !important;border-color:#2f2f35 !important;}
.pt-rule{border-color:#2f2f35 !important;}
.pt-text,.pt-text a{color:#f4f4f5 !important;}
.pt-muted,.pt-muted a{color:#b4b4bd !important;}
.pt-btn td{background-color:#fafafa !important;}
.pt-mark{border:1px solid #52525b !important;}
.pt-btn a{color:#18181b !important;border-color:#fafafa !important;}
.pt-foot{background-color:#141416 !important;}
}
[data-ogsc] .pt-text,[data-ogsc] .pt-text a{color:#f4f4f5 !important;}
[data-ogsc] .pt-muted,[data-ogsc] .pt-muted a{color:#b4b4bd !important;}
[data-ogsb] .pt-card{background-color:#18181b !important;}
[data-ogsb] .pt-page{background-color:#0f0f11 !important;}
`;

function footerHtml(shell: EmailShell, locale: Locale): string {
	const f = shell.footer;
	const links = (f.links ?? []).filter((link) => webUrl(link.url))
		.map((link) => `<a href="${escapeHtml(link.url)}" style="color:${c.text};text-decoration:underline;font-weight:600;">${escapeHtml(link.label)}</a>`)
		.join(`<span style="color:#a1a1aa;">&nbsp;&nbsp;·&nbsp;&nbsp;</span>`);
	const fallback = f.fallbackUrl && webUrl(f.fallbackUrl)
		? `<p class="pt-muted pt-fallback" style="margin:12px 0 0;font-size:12px;line-height:18px;color:${c.secondary};word-break:break-all;overflow-wrap:anywhere;">${escapeHtml(m.email_footer_fallback({}, { locale }))} <a href="${escapeHtml(f.fallbackUrl)}" style="color:${c.secondary};text-decoration:underline;word-break:break-all;">${escapeHtml(f.fallbackUrl)}</a></p>`
		: '';
	return `<tr><td class="pt-pad pt-foot pt-rule" bgcolor="${c.footerBg}" style="padding:20px 28px 22px;border-top:1px solid ${c.border};background-color:${c.footerBg};border-radius:0 0 12px 12px;font-size:13px;line-height:20px;color:${c.secondary};">
<p class="pt-muted" style="margin:0;color:${c.secondary};">${escapeHtml(f.reasonText)}</p>
${links ? `<p class="pt-text" style="margin:10px 0 0;color:${c.text};">${links}</p>` : ''}
${fallback}
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0 0;"><tr><td style="padding-right:6px;">${markHtml(16)}</td><td class="pt-muted" style="font-size:12px;line-height:16px;color:${c.secondary};">${escapeHtml(m.email_footer_via({}, { locale }))}</td></tr></table>
</td></tr>`;
}

/** Wraps an email body in the branded PocketTrail shell. */
export function brandedEmailHtml(shell: EmailShell): string {
	const locale = emailLocale(shell.locale);
	return `<!doctype html>
<html lang="${emailLang(shell.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(shell.title)}</title>
<style>${DARK_CSS}</style>
</head>
<body class="pt-page" style="margin:0;padding:0;background-color:${c.page};color:${c.text};font-family:${EMAIL_FONT};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;">${escapeHtml(shell.preheader)}${'&#847; &zwnj; &nbsp; '.repeat(12)}</div>
<table class="pt-page" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.page}" style="background-color:${c.page};table-layout:fixed;">
<tr><td class="pt-outer" align="center" style="padding:28px 16px;">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table class="pt-card" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.card}" style="max-width:600px;table-layout:fixed;background-color:${c.card};border:1px solid ${c.border};border-radius:12px;font-family:${EMAIL_FONT};">
${headerHtml(shell)}
<tr><td class="pt-pad" style="padding:28px 28px 32px;">
${shell.bodyHtml}
</td></tr>
${shell.extraRowsHtml ?? ''}
${footerHtml(shell, locale)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

// ------------------------------------------------------------- body blocks

/** The one heading of an email: what to do. */
export function emailHeadingHtml(text: string): string {
	return `<h1 class="pt-text pt-h1" style="margin:0 0 10px;font-size:24px;line-height:31px;font-weight:700;letter-spacing:-0.4px;color:${c.text};">${escapeHtml(text)}</h1>`;
}

/** The lead sentence under the heading: why it matters. Already-escaped HTML. */
export function emailLeadHtml(html: string): string {
	return `<p class="pt-muted" style="margin:0;font-size:16px;line-height:25px;color:${c.secondary};">${html}</p>`;
}

/** `<strong>` in body text color, for names inside a lead sentence. */
export function strongHtml(text: string): string {
	return `<strong class="pt-text" style="color:${c.text};font-weight:600;">${escapeHtml(text)}</strong>`;
}

/** A dark, bulletproof call-to-action button (full width on phones). */
export function emailButtonHtml(url: string, label: string): string {
	return `<table class="pt-btn" role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 0;">
<tr><td align="center" bgcolor="${c.ink}" style="border-radius:8px;background-color:${c.ink};mso-padding-alt:14px 24px;">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 24px;border:1px solid ${c.ink};border-radius:8px;font-family:${EMAIL_FONT};font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;text-align:center;">${escapeHtml(label)}</a>
</td></tr>
</table>`;
}

/** A small solid reason chip. */
export function chipHtml(label: string, tone: ChipTone): string {
	const t = CHIP_TONES[tone];
	return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background-color:${t.bg};color:${t.fg};font-size:12px;line-height:18px;font-weight:600;white-space:nowrap;">${escapeHtml(label)}</span>`;
}

/** Small uppercase section label above a block. */
export function sectionLabelHtml(text: string): string {
	return `<p class="pt-muted" style="margin:28px 0 10px;font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:${c.secondary};">${escapeHtml(text)}</p>`;
}

/** One transaction (or other record) shown as a card row. The whole row links
 * to `url`: both cells carry the same link, so any tap opens it. */
export interface EmailItem {
	url: string;
	title: string;
	/** Already formatted (`-Rp 15.000`); omitted when unknown. */
	amountLabel?: string;
	/** Already formatted statement date. */
	dateLabel?: string;
	chip?: { label: string; tone: ChipTone };
	/** Small action hint under the amount ("Open ›"). */
	actionLabel?: string;
}

export function itemCardsHtml(items: readonly EmailItem[]): string {
	const rows = items.map((item, index) => {
		const href = escapeHtml(item.url);
		const a = `style="display:block;color:${c.text};text-decoration:none;"`;
		const meta = [
			item.dateLabel ? `<span class="pt-muted" style="color:${c.secondary};">${escapeHtml(item.dateLabel)}</span>` : '',
			item.chip ? chipHtml(item.chip.label, item.chip.tone) : ''
		].filter(Boolean).join('<span style="font-size:0;">&nbsp;</span>&nbsp;&nbsp;');
		return `<tr><td class="pt-rule" style="padding:14px 16px;${index ? `border-top:1px solid ${c.border};` : ''}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td valign="top" style="vertical-align:top;"><a href="${href}" class="pt-text" ${a}><span style="display:block;font-size:15px;line-height:21px;font-weight:600;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(item.title)}</span>${meta ? `<span style="display:block;margin-top:4px;font-size:13px;line-height:20px;">${meta}</span>` : ''}</a></td>
<td valign="top" align="right" style="vertical-align:top;padding-left:12px;white-space:nowrap;text-align:right;"><a href="${href}" class="pt-text" ${a}>${item.amountLabel ? `<span style="display:block;font-size:15px;line-height:21px;font-weight:700;">${escapeHtml(item.amountLabel)}</span>` : ''}${item.actionLabel ? `<span class="pt-muted" style="display:block;margin-top:4px;font-size:13px;line-height:20px;color:${c.secondary};">${escapeHtml(item.actionLabel)}&nbsp;›</span>` : ''}</a></td>
</tr></table>
</td></tr>`;
	}).join('\n');
	return `<table class="pt-panel pt-rule" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.card}" style="border:1px solid ${c.border};border-radius:10px;border-collapse:separate;background-color:${c.card};">
${rows}
</table>`;
}

/** A plain text link line under a list ("and 9 more — see all"). */
export function moreLinkHtml(url: string, label: string): string {
	return `<p class="pt-text" style="margin:12px 0 0;font-size:14px;line-height:22px;"><a href="${escapeHtml(url)}" style="color:${c.text};font-weight:600;text-decoration:underline;">${escapeHtml(label)}&nbsp;→</a></p>`;
}

/** A tinted note box (invited-member sign-in note, context). Already-escaped HTML. */
export function noteBoxHtml(html: string): string {
	return `<table class="pt-panel pt-rule" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.panel}" style="margin:24px 0 0;background-color:${c.panel};border:1px solid ${c.border};border-radius:10px;border-collapse:separate;"><tr><td class="pt-text" style="padding:14px 16px;font-size:14px;line-height:22px;color:${c.text};">${html}</td></tr></table>`;
}

/** An inline text link in body color (never colored-only). */
export function inlineLinkHtml(url: string, label: string): string {
	return `<a href="${escapeHtml(url)}" style="color:${c.text};font-weight:600;text-decoration:underline;">${escapeHtml(label)}</a>`;
}

/** Panel with a big count, a total and reason rows (the digest summary). */
export function summaryHtml(s: {
	count: number;
	countLabel: string;
	totalLabel?: string;
	totalValue?: string;
	rows: ReadonlyArray<{ chip: { label: string; tone: ChipTone }; count: number }>;
}): string {
	const total = s.totalLabel && s.totalValue
		? `<td valign="bottom" align="right" style="vertical-align:bottom;text-align:right;padding-left:12px;"><span class="pt-muted" style="display:block;font-size:12px;line-height:16px;color:${c.secondary};">${escapeHtml(s.totalLabel)}</span><span class="pt-text" style="display:block;margin-top:2px;font-size:17px;line-height:22px;font-weight:700;color:${c.text};white-space:nowrap;">${escapeHtml(s.totalValue)}</span></td>`
		: '';
	const rows = s.rows.map((row) => `<tr><td style="padding:6px 0 0;">${chipHtml(row.chip.label, row.chip.tone)}</td><td align="right" class="pt-text" style="padding:6px 0 0;text-align:right;font-size:15px;line-height:20px;font-weight:700;color:${c.text};">${row.count}</td></tr>`).join('');
	return `<table class="pt-panel pt-rule" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.panel}" style="margin:24px 0 0;background-color:${c.panel};border:1px solid ${c.border};border-radius:10px;border-collapse:separate;">
<tr><td style="padding:16px 16px ${rows ? '12px' : '16px'};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td valign="bottom" style="vertical-align:bottom;"><span class="pt-text" style="display:block;font-size:34px;line-height:38px;font-weight:800;letter-spacing:-1px;color:${c.text};">${s.count}</span><span class="pt-muted" style="display:block;font-size:13px;line-height:18px;color:${c.secondary};">${escapeHtml(s.countLabel)}</span></td>
${total}
</tr></table>
</td></tr>
${rows ? `<tr><td class="pt-rule" style="padding:6px 16px 14px;border-top:1px solid ${c.border};"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table></td></tr>` : ''}
</table>`;
}

// ------------------------------------------------------------- plain text

/** Plain-text alternative with the same structure as the HTML part. */
export function emailText(t: {
	locale?: Locale;
	heading: string;
	lead: string;
	/** Blocks separated by blank lines. */
	blocks?: readonly string[];
	button?: EmailLink;
	footer: EmailFooter;
	orgName?: string;
}): string {
	const parts = [t.heading, t.lead];
	if (t.button) parts.push(`${t.button.label}: ${t.button.url}`);
	for (const block of t.blocks ?? []) if (block.trim()) parts.push(block.trimEnd());
	const foot = [t.footer.reasonText, ...(t.footer.links ?? []).map((link) => `${link.label}: ${link.url}`)];
	foot.push(m.email_footer_via({}, { locale: emailLocale(t.locale) }));
	parts.push(`--\n${foot.join('\n')}`);
	return `${parts.join('\n\n')}\n`;
}

// ------------------------------------------------------------- formatting

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/** A statement date (`YYYY-MM-DD`, already Asia/Jakarta) for people:
 * `4 Mar 2025` (en, as fmtDate) or `4 Mei 2025` (id). */
export function emailDate(iso: string, locale: Locale | undefined): string {
	if (emailLocale(locale) === 'en') return fmtDate(iso);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	return match ? `${Number(match[3])} ${MONTHS_ID[Number(match[2]) - 1] ?? ''} ${match[1]}` : iso;
}

/** An instant in Jakarta time with its zone: `23 Nov 2026, 14:35 WIB (UTC+07:00)`
 * (en) or `23 Nov 2026, 14.35 WIB` (id). */
export function emailMoment(instant: number | string, locale: Locale | undefined): string {
	const stamp = fmtTs(instant);
	const date = emailDate(stamp.slice(0, 10), locale);
	return emailLocale(locale) === 'en'
		? `${date}, ${stamp.slice(11)} WIB (UTC+07:00)`
		: `${date}, ${stamp.slice(11).replace(':', '.')} WIB`;
}
