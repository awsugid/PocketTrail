// The one branded shell every PocketTrail email uses (invitations,
// assignments, mentions, purposes, digests, explanation requests).
//
// Self-contained for mail clients: inline styles and presentation tables, no
// remote fonts, scripts or tracking. The PocketTrail mark is drawn with a
// table cell (no image), so blocked images never leave a hole. The header
// co-brands the organization: its name beside an initials monogram, or its
// uploaded logo when `orgLogoUrl` is given (the only image an email carries).

import { initials } from '#lib/components/list/helpers.ts';
import type { Locale } from '#lib/i18n.ts';

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]!);
}

/** Locales whose email templates are actually translated. The recipient's
 * locale is threaded through every email (so `m.some_key({}, { locale })` can be
 * used in a template), but `<html lang>` only claims a language the text is
 * really written in. Add `'id'` here when the templates get Indonesian wording. */
const TRANSLATED_EMAIL_LOCALES: ReadonlySet<Locale> = new Set<Locale>(['en']);

/** The `lang` attribute for an email written for `locale`. */
export function emailLang(locale: Locale | undefined): Locale {
	return locale && TRANSLATED_EMAIL_LOCALES.has(locale) ? locale : 'en';
}

/** Footer link text for notification preferences (email templates are English until translated). */
export const PREFERENCES_LINK_LABEL = 'Choose which emails you get';

/** Where the footer link points: the Notifications section of the profile page. */
export const preferencesUrl = (baseUrl: string): string => `${baseUrl}/account#notifications`;

export const EMAIL_COLORS = {
	ink: '#27272a',
	paper: '#fafafa',
	text: '#18181b',
	secondary: '#62626b',
	border: '#e4e4e7',
	trail: '#b45309',
	trailOnInk: '#f0b36b',
	trailWash: '#f3d9bf',
	attentionText: '#9a4614',
	attentionBg: '#fff2e8',
	footerBg: '#f4f4f5'
} as const;

const c = EMAIL_COLORS;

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
	/** Plain sentence for the footer, after "PocketTrail · Org". */
	footerNote: string;
	/** Absolute link to the recipient's notification preferences (/account#notifications).
	 * Shown in the footer of every opt-out-able email; omitted for invitations. */
	preferencesUrl?: string;
}

function markHtml(): string {
	// 24px ink tile with the paper "P" and the amber trail dot beneath it.
	return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr><td width="24" height="24" align="center" valign="middle" bgcolor="${c.ink}" style="width:24px;height:24px;border-radius:6px;background-color:${c.ink};font-size:14px;line-height:14px;font-weight:700;color:${c.paper};font-family:Arial,Helvetica,sans-serif;text-align:center;">P<span style="display:block;margin:1px auto 0;width:4px;height:4px;border-radius:2px;background-color:${c.trailOnInk};font-size:0;line-height:0;">&nbsp;</span></td></tr></table>`;
}

function orgBadgeHtml(orgName: string, orgLogoUrl?: string): string {
	if (orgLogoUrl && /^https?:\/\//i.test(orgLogoUrl)) {
		return `<img src="${escapeHtml(orgLogoUrl)}" width="24" height="24" alt="" style="display:block;width:24px;height:24px;border-radius:6px;border:0;">`;
	}
	return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr><td width="24" height="24" align="center" valign="middle" bgcolor="${c.trailWash}" style="width:24px;height:24px;border-radius:6px;background-color:${c.trailWash};font-size:10px;line-height:24px;font-weight:700;color:${c.attentionText};font-family:Arial,Helvetica,sans-serif;text-align:center;">${escapeHtml(initials(orgName))}</td></tr></table>`;
}

function headerHtml(shell: EmailShell): string {
	const org = shell.orgName
		? `<td style="padding:0 12px;"><div style="width:1px;height:24px;background-color:#d4d4d8;font-size:0;line-height:0;">&nbsp;</div></td>
<td style="padding-right:8px;">${orgBadgeHtml(shell.orgName, shell.orgLogoUrl)}</td>
<td style="font-size:14px;line-height:20px;font-weight:600;color:${c.text};overflow-wrap:anywhere;">${escapeHtml(shell.orgName)}</td>`
		: '';
	return `<tr><td style="padding:16px 24px;border-bottom:1px solid ${c.border};">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
<td style="padding-right:8px;">${markHtml()}</td>
<td style="font-size:16px;line-height:20px;font-weight:700;letter-spacing:-0.3px;color:${c.text};white-space:nowrap;">PocketTrail</td>
${org}
</tr></table>
</td></tr>`;
}

/** Wraps an email body in the branded PocketTrail shell. */
export function brandedEmailHtml(shell: EmailShell): string {
	const who = shell.orgName ? `PocketTrail · ${escapeHtml(shell.orgName)}` : 'PocketTrail';
	return `<!doctype html>
<html lang="${emailLang(shell.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(shell.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:${c.footerBg};color:${c.text};font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(shell.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${c.footerBg};table-layout:fixed;">
<tr><td align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;table-layout:fixed;background-color:#ffffff;border:1px solid ${c.border};border-top:3px solid ${c.trail};border-radius:12px;">
${headerHtml(shell)}
<tr><td style="padding:28px 24px 32px;">
${shell.bodyHtml}
</td></tr>
${shell.extraRowsHtml ?? ''}
<tr><td style="padding:16px 24px;border-top:1px solid ${c.border};background-color:${c.footerBg};border-radius:0 0 12px 12px;font-size:12px;line-height:20px;color:${c.secondary};">
<p style="margin:0;font-weight:700;">${who}</p>
<p style="margin:0;">${escapeHtml(shell.footerNote)}</p>${shell.preferencesUrl ? `
<p style="margin:0;"><a href="${escapeHtml(shell.preferencesUrl)}" style="color:${c.attentionText};text-decoration:underline;">${PREFERENCES_LINK_LABEL}</a></p>` : ''}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** A dark, bulletproof call-to-action button. */
export function emailButtonHtml(url: string, label: string, align: 'left' | 'center' = 'left'): string {
	return `<table role="presentation" ${align === 'center' ? 'align="center" ' : ''}cellspacing="0" cellpadding="0" border="0" style="margin:24px ${align === 'center' ? 'auto' : '0'} 0;">
<tr><td align="center" bgcolor="${c.ink}" style="border-radius:6px;mso-padding-alt:12px 20px;">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border:1px solid ${c.ink};border-radius:6px;font-size:15px;line-height:22px;font-weight:700;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a>
</td></tr>
</table>`;
}
