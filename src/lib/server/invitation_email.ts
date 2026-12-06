import type { SmtpMessage } from './smtp';
import { brandedEmailHtml, emailButtonHtml, escapeHtml } from './email_layout';
import { BASE_LOCALE, type Locale } from '#lib/i18n.ts';

export interface InvitationEmail {
	email: string;
	organization: string;
	role: string;
	expiresAt: number;
	acceptUrl: string;
	/** Uploaded organization logo (public URL) for the header, if any. */
	orgLogoUrl?: string;
	/** Recipient's locale (their saved users.language, else the default `id`). */
	locale?: Locale;
}


/** Branded, self-contained email (email_layout.ts): inline styles and
 * presentation tables, no remote fonts or tracking, and an image only for an
 * uploaded organization logo; with an equivalent plain-text alternative. */
export function invitationMessage(invitation: InvitationEmail): SmtpMessage {
	const { email, organization, role, expiresAt, acceptUrl } = invitation;
	if (!['https:', 'http:'].includes(new URL(acceptUrl).protocol)) {
		throw new Error('Invalid invitation URL.');
	}
	// Invitees may not have an account yet, and no recipient timezone is stored.
	// Use the agreed Jakarta fallback, never the sender's or server's timezone.
	const expires = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric', month: 'short', year: 'numeric',
		hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jakarta'
	}).format(expiresAt) + ' WIB (UTC+07:00)';
	const orgHtml = escapeHtml(organization);
	const roleHtml = escapeHtml(role);
	const emailHtml = escapeHtml(email);
	const urlHtml = escapeHtml(acceptUrl);
	const expiresHtml = escapeHtml(expires);
	return {
		to: email,
		subject: `Join ${organization} on PocketTrail`,
		body: `You're invited to join ${organization} on PocketTrail as ${role}.\n\nAccept invitation:\n${acceptUrl}\n\nSign in with the Google account for ${email}.\nThis single-use invitation expires ${expires}.\n\nIf you weren't expecting this invitation, you can safely ignore it.\nFinancial details stay in PocketTrail; this email carries none.\n`,
		html: brandedEmailHtml({
			title: 'PocketTrail invitation',
			locale: invitation.locale ?? BASE_LOCALE,
			preheader: `Your invitation to ${organization}. Accept to join as ${role}.`,
			orgName: organization,
			orgLogoUrl: invitation.orgLogoUrl,
			bodyHtml: `<h1 style="margin:0 0 12px;font-size:26px;line-height:34px;font-weight:700;letter-spacing:-0.5px;color:#18181b;">You're invited.</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:26px;color:#62626b;">Join <strong style="color:#18181b;overflow-wrap:anywhere;">${orgHtml}</strong> on PocketTrail as <strong style="color:#18181b;overflow-wrap:anywhere;">${roleHtml}</strong>.</p>
<p style="margin:0 0 4px;font-size:14px;line-height:22px;color:#62626b;">Sign in with your Google account</p>
<p style="margin:0;font-size:16px;line-height:24px;font-weight:700;color:#18181b;word-break:break-all;">${emailHtml}</p>
${emailButtonHtml(acceptUrl, 'Accept invitation')}
<p style="margin:20px 0 0;font-size:13px;line-height:21px;color:#62626b;">This invitation works once and expires <strong style="color:#18181b;">${expiresHtml}</strong>.</p>`,
			extraRowsHtml: `<tr><td style="padding:20px 24px;border-top:1px solid #e4e4e7;">
<p style="margin:0 0 8px;font-size:13px;line-height:21px;color:#62626b;">Button not working? Copy this link into your browser:</p>
<p style="margin:0;font-size:12px;line-height:20px;word-break:break-all;overflow-wrap:anywhere;"><a href="${urlHtml}" style="color:#9a4614;text-decoration:underline;word-break:break-all;overflow-wrap:anywhere;">${urlHtml}</a></p>
<p style="margin:12px 0 0;font-size:13px;line-height:21px;color:#62626b;">If you weren't expecting this invitation, you can safely ignore it.</p>
</td></tr>`,
			footerNote: 'Financial details stay in PocketTrail. This email carries none.'
		})
	};
}
