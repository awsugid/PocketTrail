import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { consentCoverage, consentNever, scopeLabels } from '#lib/consent.ts';
import { overwriteGetLocale } from '#lib/paraglide/runtime.js';

// The wording is localised; these assertions pin the English text.
overwriteGetLocale(() => 'en');

describe('AI-client consent wording', () => {
	it('states plainly that a user-wide grant covers every organization, now and in future', () => {
		const coverage = consentCoverage('Claude', { kind: 'user' });
		expect(coverage.title).toBe('Covers every organization you belong to, now and in future');
		expect(coverage.body).toContain('Organizations you join later are included automatically');
		expect(coverage.body).toContain('Leaving an organization removes access to it immediately');
		expect(coverage.body).toContain('Claude can do only what your role there allows');
	});

	it('keeps legacy single-organization wording for org-bound grants', () => {
		const coverage = consentCoverage('Claude', { kind: 'org', orgName: 'Synthetic Org' });
		expect(coverage.title).toBe('Covers only Synthetic Org');
		expect(coverage.title).not.toMatch(/every organization|future/);
	});

	it('lists each requested scope as a readable sentence, in a stable order', () => {
		expect(scopeLabels(['tags:write', 'finance:read'])).toEqual([
			'Read transactions, receipt status and finance summaries',
			'Tag transactions'
		]);
		expect(scopeLabels(['purposes:write'])[0]).toMatch(/only where your role allows, never for expenses you're responsible for/);
		expect(scopeLabels(['unknown:scope'])).toEqual([]);
		expect(consentNever()).toContain('Move money or make payments');
	});

	it('words the claim scopes: read the pool redacted, submit and comment, never decide or pay', () => {
		const [read, write] = scopeLabels(['claims:write', 'claims:read']);
		expect(read).toMatch(/Read reimbursement claims/);
		expect(read).toMatch(/without claimants' emails or bank details/);
		expect(write).toMatch(/Submit reimbursement claims/);
		expect(write).toMatch(/cannot approve, decline or pay/);
		expect(scopeLabels(['finance:read', 'claims:read'])).toHaveLength(2);
		expect(consentNever()).toContain('Approve, decline or pay reimbursement claims');
	});

	it('words the project scopes: read incl. ticket figures never the token, write only where the role allows', () => {
		const [read, write] = scopeLabels(['projects:write', 'projects:read']);
		expect(read).toMatch(/Read projects/);
		expect(read).toMatch(/never the ticketing token/);
		expect(write).toMatch(/only where your role allows project management/);
		expect(scopeLabels(['purposes:write'])[0]).toMatch(/Create purposes/);
	});

	it('renders the consent page inside the branded frame with the skip-link target and a guarded form', () => {
		const page = readFileSync(new URL('../src/routes/oauth/authorize/+page.svelte', import.meta.url), 'utf8');
		const frame = readFileSync(new URL('../src/lib/components/AuthFrame.svelte', import.meta.url), 'utf8');
		expect(page).toContain('<AuthFrame wide>');
		expect(frame).toContain('id="main"');
		expect(page).toContain('use:submit');
		expect(page.indexOf('consent-actions')).toBeLessThan(page.indexOf('consentFinePrint()}'));
	});
});
