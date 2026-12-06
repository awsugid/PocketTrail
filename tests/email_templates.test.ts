import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PREVIEW_EMAILS, DIGEST_17, ORG_WITH_LOGO, PREVIEW_BASE_URL } from './fixtures/emails';
import { digestMessage, sortDigestItems } from '#lib/server/notification_templates.ts';
import { digestReason } from '#lib/server/notification_mail.ts';

const LOCALES = ['id', 'en'] as const;

/** Text a reader sees in the HTML body, without the small fallback-link line. */
function visibleText(html: string, keepFallback = false): string {
	let body = html.replace(/<head>[\s\S]*?<\/head>/, '');
	if (!keepFallback) body = body.replace(/<p class="pt-muted pt-fallback"[\s\S]*?<\/p>/, '');
	return body.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
}

describe('every transactional email template', () => {
	for (const email of PREVIEW_EMAILS) {
		for (const locale of LOCALES) {
			it(`${email.id} (${locale}) renders HTML and plain text with no raw URL in the body`, () => {
				const message = email.render(locale);
				expect(message.subject.trim()).not.toBe('');
				expect(message.html).toMatch(/^<!doctype html>/);
				expect(message.html).toContain(`<html lang="${locale}">`);
				expect(message.html).toContain('<meta name="color-scheme" content="light dark">');
				expect(message.html).toContain('role="presentation"');
				expect(message.html).not.toMatch(/<script|<link|@import/i);
				// Exactly one raw URL, in the fallback line; everything else is a button, card or labeled link.
				expect(visibleText(message.html!)).not.toMatch(/https?:\/\//);
				expect(visibleText(message.html!, true).match(/https?:\/\//g)).toHaveLength(1);
				// No unrendered placeholders, no "(s)" pluralization.
				for (const part of [message.subject, message.body, visibleText(message.html!)]) {
					expect(part).not.toMatch(/\{\w+\}|\(s\)/);
				}
				expect(message.body).toContain(`${PREVIEW_BASE_URL}/`);
			});
		}
		it(`${email.id} is really translated: id and en differ`, () => {
			const id = email.render('id');
			const en = email.render('en');
			expect(id.subject).not.toBe(en.subject);
			expect(id.body).not.toBe(en.body);
		});
	}
});

describe('weekly digest', () => {
	it('summarizes counts per reason and the total, shows 8 urgent cards and "and N more"', () => {
		const mail = digestMessage(ORG_WITH_LOGO, { email: 'a@example.test', name: 'A', invited: false, locale: 'id' }, DIGEST_17, PREVIEW_BASE_URL);
		expect(mail.subject).toBe('17 transaksi masih nunggu kamu lengkapi — AWS User Group Indonesia');
		expect(mail.html).toContain('Perlu revisi');
		expect(mail.html).toContain('Dan 9 lainnya — lihat semua');
		expect(mail.html).toContain(`href="${PREVIEW_BASE_URL}/org/indonesia/actions"`);
		expect(mail.html!.match(/\/transactions\/\d+"/g)!.length).toBe(16); // 8 cards x 2 linked cells
		expect(mail.html).toContain('Total pengeluaran');
		expect(mail.body).toContain('Hotel Ibis Jakarta Kuningan · -Rp 4.250.000 · 12 Sep 2026 · Perlu revisi');
		expect(mail.body).toContain('- Butuh bukti: 9');
		const en = digestMessage(ORG_WITH_LOGO, { email: 'a@example.test', name: 'A', invited: false, locale: 'en' }, DIGEST_17.slice(0, 1), PREVIEW_BASE_URL);
		expect(en.subject).toBe('1 transaction still needs your documentation — AWS User Group Indonesia');
		expect(en.html).not.toContain('more — see all');
		// Two or fewer items: no summary box, the cards say it all.
		expect(en.html).not.toContain('Total spending');
		expect(en.html).toContain('Open&nbsp;›');
	});

	it('totals spending only: income is listed and counted but never added', () => {
		const mail = digestMessage(ORG_WITH_LOGO, { email: 'a@example.test', name: 'A', invited: false, locale: 'en' }, [
			{ txnId: 1, date: '2026-01-01', counterparty: 'Shop', amountMinor: -150_000_00, reason: 'needs_evidence' },
			{ txnId: 2, date: '2026-01-02', counterparty: 'Sponsor', amountMinor: 5_000_000_00, reason: 'needs_notes' },
			{ txnId: 3, date: '2026-01-03', counterparty: 'Cafe', amountMinor: -50_000_00, reason: 'needs_evidence' }
		], PREVIEW_BASE_URL);
		expect(mail.html).toContain('Total spending');
		expect(mail.html).toContain('Rp 200.000');
		expect(mail.html).not.toContain('Rp 5.200.000');
		expect(mail.body).toContain('Total spending: Rp 200.000');
	});

	it('puts changes requested first, then the oldest', () => {
		const sorted = sortDigestItems([
			{ txnId: 1, date: '2026-01-05', counterparty: 'a', amountMinor: -1, reason: 'needs_evidence' },
			{ txnId: 2, date: '2026-03-01', counterparty: 'b', amountMinor: -1, reason: 'changes_requested' },
			{ txnId: 3, date: '2026-01-01', counterparty: 'c', amountMinor: 1, reason: 'needs_notes' }
		]);
		expect(sorted.map((item) => item.txnId)).toEqual([2, 3, 1]);
	});

	it('derives the reason from the current transaction', () => {
		const base = { status: 'pending', amount_minor: -100, evidence_count: 0, evidence_unavailable_reason: '', allocated: 0 };
		expect(digestReason({ ...base, status: 'changes_requested' })).toBe('changes_requested');
		expect(digestReason({ ...base, amount_minor: 100 })).toBe('needs_notes');
		expect(digestReason(base)).toBe('needs_evidence');
		expect(digestReason({ ...base, evidence_count: 1 })).toBe('needs_details');
		expect(digestReason({ ...base, allocated: 1 })).toBe('needs_details');
	});
});

describe('email copy', () => {
	it('every email_* key has its own Indonesian wording (none left as English)', () => {
		const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')) as Record<string, string>;
		const id = JSON.parse(readFileSync(new URL('../messages/id.json', import.meta.url), 'utf8')) as Record<string, string>;
		const keys = Object.keys(en).filter((key) => key.startsWith('email_'));
		expect(keys.length).toBeGreaterThan(50);
		for (const key of keys) {
			expect(id[key], key).toBeTypeOf('string');
			expect(id[key], key).not.toBe(en[key]);
		}
	});
});

describe('header and footer', () => {
	it('lead with the organization; PocketTrail signs off in the footer with one settings link', () => {
		const mail = PREVIEW_EMAILS.find((email) => email.id === 'digest')!.render('id');
		expect(mail.html).toContain('text-overflow:ellipsis;">AWS User Group Indonesia</div>');
		expect(mail.html).toContain('Dikirim lewat PocketTrail');
		expect(mail.html).toContain(`href="${PREVIEW_BASE_URL}/account#notifications"`);
		expect(mail.html).not.toContain('Buka AWS User Group Indonesia');
		expect(mail.body).toContain(`Atur notifikasi: ${PREVIEW_BASE_URL}/account#notifications`);
		const invite = PREVIEW_EMAILS.find((email) => email.id === 'invitation')!.render('id');
		expect(invite.html).not.toContain('account#notifications');
		expect(invite.html).not.toContain('Detail keuangannya');
	});

	it('names who wrote and the keperluan, never the message text', () => {
		const mention = PREVIEW_EMAILS.find((email) => email.id === 'mention')!.render('id');
		expect(mention.subject).toBe('Budi Santoso mention kamu di diskusi — AWS User Group Indonesia');
		const purpose = PREVIEW_EMAILS.find((email) => email.id === 'purpose-message')!.render('id');
		expect(purpose.html).toContain('Budi Santoso nulis pesan di keperluan “Meetup Desember”');
		expect(purpose.html).toContain('Rp 3.250.000');
		const explain = PREVIEW_EMAILS.find((email) => email.id === 'explain')!.render('en');
		expect(explain.html).toContain('Sewa Proyektor Bintang');
		expect(explain.html).not.toContain('/transactions/');
	});
});
