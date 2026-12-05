import { describe, expect, it } from 'vitest';
import { brandedEmailHtml } from '#lib/server/email_layout.ts';
import { digestMessage, explainMessage } from '#lib/server/notification_mail.ts';
import { orgInitials } from '#lib/brand/initials.ts';

const org = { name: 'AWS User Group Indonesia', slug: 'aws-ug-id' };
const recipient = { email: 'member@example.test', name: 'Member', invited: false };
const base = 'https://pocket.example.test';

describe('branded email shell', () => {
	it('co-brands PocketTrail with the organization initials, and a logo only when given', () => {
		const html = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, bodyHtml: '<p>x</p>', footerNote: 'note' });
		expect(html).toContain('>PocketTrail</td>');
		expect(html).toContain('>AU</td>');
		expect(html).not.toMatch(/<img/);
		const withLogo = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, orgLogoUrl: `${base}/logo.png`, bodyHtml: '', footerNote: '' });
		expect(withLogo).toContain(`<img src="${base}/logo.png"`);
		const unsafe = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, orgLogoUrl: 'javascript:alert(1)', bodyHtml: '', footerNote: '' });
		expect(unsafe).not.toMatch(/<img/);
	});

	it('puts the explanation request on the shared layout, linking only to My work', () => {
		const mail = explainMessage(org, recipient, base);
		expect(mail.html).toMatch(/^<!doctype html>/);
		expect(mail.html).toContain('PocketTrail · AWS User Group Indonesia');
		expect(mail.html).toContain(`${base}/org/aws-ug-id/actions`);
		expect(mail.html).toContain('Open My work');
		expect(mail.html).not.toContain('/transactions/');
		expect(mail.body).toContain('Why did these expenses happen?');
	});

	it('keeps the digest plain-text part and brands the HTML part', () => {
		const mail = digestMessage(org, recipient, [3, 4], base);
		expect(mail.body).toContain(`${base}/org/aws-ug-id/transactions/3`);
		expect(mail.html).toContain('Your weekly digest');
		expect(mail.html).toContain('border-top:3px solid #b45309');
	});

	it('derives initials from the first two significant words', () => {
		expect(orgInitials('AWS User Group Indonesia')).toBe('AU');
		expect(orgInitials('The Jakarta Python Meetup')).toBe('JP');
		expect(orgInitials('Jakarta — synthetic demo')).toBe('JS');
		expect(orgInitials('   ')).toBe('?');
	});
});
