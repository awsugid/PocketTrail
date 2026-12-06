import type { SmtpMessage } from './smtp';
import {
	brandedEmailHtml, emailButtonHtml, emailHeadingHtml, emailLeadHtml, emailLocale, emailMoment, emailText, escapeHtml,
	noteBoxHtml, strongHtml
} from './email_layout';
import type { Locale } from '#lib/i18n.ts';
import * as m from '#lib/paraglide/messages.js';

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

/** Branded, self-contained email (email_layout.ts) in the invitee's locale:
 * one button to accept, the Google account to use and the expiry; the raw link
 * appears only as the small fallback line. With an equivalent plain-text part. */
export function invitationMessage(invitation: InvitationEmail): SmtpMessage {
	const { email, organization, role, expiresAt, acceptUrl } = invitation;
	if (!['https:', 'http:'].includes(new URL(acceptUrl).protocol)) {
		throw new Error('Invalid invitation URL.');
	}
	const locale = emailLocale(invitation.locale);
	// Invitees may not have an account yet, and no recipient timezone is stored.
	// Use the agreed Jakarta fallback, never the sender's or server's timezone.
	const expires = emailMoment(expiresAt, locale);
	const subject = m.email_invitation_subject({ org: organization }, { locale });
	const heading = m.email_invitation_heading({ org: organization }, { locale });
	const lead = m.email_invitation_lead({ role }, { locale });
	const leadHtml = escapeHtml(m.email_invitation_lead({ role: '\u0001' }, { locale })).replace('\u0001', strongHtml(role));
	const accountLabel = m.email_invitation_account_label({}, { locale });
	const expiry = m.email_invitation_expiry({ expires }, { locale });
	const ignore = m.email_invitation_ignore({}, { locale });
	const button = { url: acceptUrl, label: m.email_invitation_button({}, { locale }) };
	const footer = {
		reasonText: m.email_invitation_footer_reason({ org: organization, email }, { locale }),
		fallbackUrl: acceptUrl
	};
	return {
		to: email,
		subject,
		body: emailText({
			locale, heading, lead, button, footer, orgName: organization,
			blocks: [`${accountLabel}: ${email}`, `${expiry}\n${ignore}`]
		}),
		html: brandedEmailHtml({
			title: m.email_invitation_title({}, { locale }),
			locale,
			preheader: m.email_invitation_preheader({ org: organization, role }, { locale }),
			orgName: organization,
			orgLogoUrl: invitation.orgLogoUrl,
			bodyHtml: `${emailHeadingHtml(heading)}
${emailLeadHtml(leadHtml)}
${noteBoxHtml(`<span class="pt-muted" style="display:block;font-size:13px;line-height:20px;color:#52525b;">${escapeHtml(accountLabel)}</span><span style="display:block;font-size:16px;line-height:24px;font-weight:700;word-break:break-all;">${escapeHtml(email)}</span>`)}
${emailButtonHtml(acceptUrl, button.label)}
<p class="pt-muted" style="margin:20px 0 0;font-size:14px;line-height:22px;color:#52525b;">${escapeHtml(expiry)}</p>
<p class="pt-muted" style="margin:8px 0 0;font-size:14px;line-height:22px;color:#52525b;">${escapeHtml(ignore)}</p>`,
			footer
		})
	};
}
