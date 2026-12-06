import { describe, expect, it, vi } from 'vitest';

// Spy on the shared shell: it is the one place every email template passes through.
vi.mock('#lib/server/email_layout.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/server/email_layout.ts')>();
	return { ...actual, brandedEmailHtml: vi.fn(actual.brandedEmailHtml) };
});

import { brandedEmailHtml, emailLang } from '#lib/server/email_layout.ts';
import { invitationMessage } from '#lib/server/invitation_email.ts';
import { messageFor, type OutboxMailRow } from '#lib/server/notification_mail.ts';

const shell = vi.mocked(brandedEmailHtml);
// Each assertion reads the call made just before it.
const lastLocale = () => shell.mock.calls.at(-1)?.[0].locale;

const row = (language: string | null | undefined): OutboxMailRow => ({
	id: 1, kind: 'digest', to_membership_id: 1, transaction_id: null, purpose_id: null, body: '', attempts: 0,
	email: 'member@example.test', name: 'Member', invited: 0, org_name: 'Synthetic Community', org_slug: 'synthetic',
	txn_date: null, counterparty: null, amount_minor: null, language
});
const base = 'https://pocket.example.test';

describe('recipient locale reaches the email shell', () => {
	it('notification mail: the recipient saved language, else the default id', () => {
		messageFor({ kind: 'digest', rows: [row('en')] }, base);
		expect(lastLocale()).toBe('en');
		messageFor({ kind: 'digest', rows: [row(null)] }, base);
		expect(lastLocale()).toBe('id');
		messageFor({ kind: 'digest', rows: [row(undefined)] }, base);
		expect(lastLocale()).toBe('id');
		messageFor({ kind: 'digest', rows: [row('xx')] }, base);
		expect(lastLocale()).toBe('id');
	});

	it('invitation mail: the invitee locale, defaulting to id', () => {
		const invitation = { email: 'guest@example.test', organization: 'Synthetic Community', role: 'Member', expiresAt: Date.UTC(2026, 10, 23), acceptUrl: `${base}/invitations/accept?token=t` };
		invitationMessage({ ...invitation, locale: 'en' });
		expect(lastLocale()).toBe('en');
		invitationMessage(invitation);
		expect(lastLocale()).toBe('id');
	});
});

describe('emailLang', () => {
	it('only claims a language the templates are written in (English until id is translated)', () => {
		expect(emailLang('en')).toBe('en');
		expect(emailLang('id')).toBe('en');
		expect(emailLang(undefined)).toBe('en');
	});
});
