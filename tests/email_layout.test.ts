import { describe, expect, it } from 'vitest';
import { brandedEmailHtml } from '#lib/server/email_layout.ts';
import { digestMessage, explainMessage } from '#lib/server/notification_mail.ts';

const org = { name: 'AWS User Group Indonesia', slug: 'aws-ug-id' };
const recipient = { email: 'member@example.test', name: 'Member', invited: false, locale: 'en' as const };
const base = 'https://pocket.example.test';
const footer = { reasonText: 'why' };

describe('branded email shell', () => {
	it('leads the header with the organization monogram (or logo) and signs off with PocketTrail in the footer', () => {
		const html = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, bodyHtml: '<p>x</p>', footer });
		expect(html).toContain('>AU</td>');
		expect(html).toContain(`>${org.name}</div>`);
		expect(html).toContain('Dikirim lewat PocketTrail');
		expect(html).not.toMatch(/<img/);
		const withLogo = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, orgLogoUrl: `${base}/logo.png`, bodyHtml: '', footer });
		expect(withLogo).toContain(`<img src="${base}/logo.png"`);
		const unsafe = brandedEmailHtml({ title: 't', preheader: 'p', orgName: org.name, orgLogoUrl: 'javascript:alert(1)', bodyHtml: '', footer });
		expect(unsafe).not.toMatch(/<img/);
	});

	it('footer: why, labeled links and the fallback line; unsafe links dropped', () => {
		const html = brandedEmailHtml({ title: 't', preheader: 'p', locale: 'en', orgName: org.name, bodyHtml: '', footer: {
			reasonText: 'Because.', links: [{ label: 'Settings', url: `${base}/account` }, { label: 'Bad', url: 'javascript:x' }], fallbackUrl: `${base}/go`
		} });
		expect(html).toContain('Because.');
		expect(html).toContain(`href="${base}/account"`);
		expect(html).not.toContain('javascript:');
		expect(html).toContain(`Button not working? Open this link: <a href="${base}/go"`);
		expect(html).toContain('Sent via PocketTrail');
	});

	it('puts the explanation request on the shared layout, linking only to My work', () => {
		const mail = explainMessage(org, recipient, base);
		expect(mail.html).toMatch(/^<!doctype html>/);
		expect(mail.html).toContain(`${base}/org/aws-ug-id/actions`);
		expect(mail.html).toContain('Open My work');
		expect(mail.html).not.toContain('/transactions/');
		expect(mail.html).not.toContain('Rp');
		expect(mail.body).toContain('What were these expenses for?');
	});

	it('digest without send-time facts still links each transaction', () => {
		const items = [3, 4].map((txnId) => ({ txnId, date: null, counterparty: null, amountMinor: null, reason: null }));
		const mail = digestMessage(org, recipient, items, base);
		expect(mail.body).toContain(`${base}/org/aws-ug-id/transactions/3`);
		expect(mail.html).toContain('Transaction #4');
		expect(mail.html).toContain('Your documentation is waiting');
	});
});
