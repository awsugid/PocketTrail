import { describe, expect, it } from 'vitest';
import { invitationMessage } from '#lib/server/invitation_email.ts';

const invitation = {
	email: 'guest@example.test',
	organization: 'Synthetic Community',
	role: 'Inventory Maintainer',
	expiresAt: Date.UTC(2026, 10, 23, 7, 35),
	acceptUrl: 'https://pocket.example.test/invitations/accept?token=synthetic-token',
	locale: 'en' as const
};

describe('invitation email', () => {
	it('provides branded HTML and equivalent plain text with the same acceptance link', () => {
		const message = invitationMessage(invitation);
		expect(message.to).toBe(invitation.email);
		expect(message.subject).toBe('Join Synthetic Community on PocketTrail');
		expect(message.html).toContain('Accept invitation</a>');
		expect(message.html).toContain(`href="${invitation.acceptUrl}"`);
		for (const content of [message.body, message.html]) {
			expect(content).toContain(invitation.organization);
			expect(content).toContain(invitation.role);
			expect(content).toContain(invitation.email);
			expect(content).toContain('23 Nov 2026, 14:35 WIB (UTC+07:00)');
			expect(content).toContain('Sent via PocketTrail');
			expect(content).not.toContain('Financial details stay in PocketTrail');
		}
		expect(message.body).toContain(invitation.acceptUrl);
		// The raw link shows only in the small fallback line.
		expect(message.html!.split(`>${invitation.acceptUrl}<`).length).toBe(2);
		expect(message.html).toContain('role="presentation"');
		expect(message.html).not.toMatch(/<script|<img|<link|@import/i);
	});

	it('uses the Jakarta calendar date when expiry crosses midnight there', () => {
		const message = invitationMessage({ ...invitation, expiresAt: Date.UTC(2026, 10, 23, 20, 35) });
		for (const content of [message.body, message.html]) {
			expect(content).toContain('24 Nov 2026, 03:35 WIB (UTC+07:00)');
		}
	});

	it('is written in Indonesian by default', () => {
		const message = invitationMessage({ ...invitation, locale: undefined });
		expect(message.subject).toBe('Kamu diundang gabung ke Synthetic Community di PocketTrail');
		expect(message.html).toContain('Terima undangan</a>');
		expect(message.body).toContain('23 Nov 2026, 14.35 WIB');
		expect(message.html).toContain('<html lang="id">');
	});

	it('uses the shared branded shell: organization monogram in the header, PocketTrail in the footer', () => {
		const { html } = invitationMessage(invitation);
		// No uploaded logo: the organization gets its initials, not an image.
		expect(html).toContain('>SC</td>');
		expect(html).toContain('>Synthetic Community</div>');
		expect(html).toContain('Sent via PocketTrail');
	});

	it('shows an uploaded organization logo when one is given', () => {
		const { html } = invitationMessage({ ...invitation, orgLogoUrl: 'https://pocket.example.test/org-logo/synthetic.png' });
		expect(html).toContain('<img src="https://pocket.example.test/org-logo/synthetic.png"');
		expect(html).not.toContain('>SC</td>');
	});

	it('escapes organization, role, mailbox and link data before inserting HTML', () => {
		const message = invitationMessage({
			...invitation,
			organization: '<img src=x onerror="alert(1)"> & Team',
			role: '<script>alert(1)</script>',
			email: "guest'o@example.test",
			acceptUrl: invitation.acceptUrl + '&next=" onclick="alert(1)'
		});
		expect(message.html).toContain('&lt;img');
		expect(message.html).toContain('&amp; Team');
		expect(message.html).toContain('&lt;script&gt;');
		expect(message.html).toContain('guest&#39;o@example.test');
		expect(message.html).toContain('&amp;next=&quot; onclick=&quot;');
		expect(message.html).not.toMatch(/<script|<img|href="[^"]*" onclick=/i);
	});

	it('rejects non-web acceptance links', () => {
		expect(() => invitationMessage({ ...invitation, acceptUrl: 'javascript:alert(1)' })).toThrow('Invalid invitation URL');
	});
});
