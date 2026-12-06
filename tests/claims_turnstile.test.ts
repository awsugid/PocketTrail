import { describe, expect, it, vi } from 'vitest';
import {
	TURNSTILE_ACTION,
	TURNSTILE_TEST_FAIL_SECRET_KEY,
	TURNSTILE_TEST_SECRET_KEY,
	TURNSTILE_TEST_SITE_KEY,
	turnstileConfig,
	verifyTurnstile
} from '#lib/server/claims/turnstile.ts';

describe('turnstileConfig', () => {
	it('uses the configured keys', () => {
		expect(turnstileConfig({ TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret' })).toEqual({ siteKey: 'site', secretKey: 'secret' });
	});
	it('falls back to the always-pass test keys only in local development', () => {
		expect(turnstileConfig({ LOCAL_DEV: 'true' })).toEqual({ siteKey: TURNSTILE_TEST_SITE_KEY, secretKey: TURNSTILE_TEST_SECRET_KEY });
		expect(turnstileConfig({})).toBeNull();
		expect(turnstileConfig({ TURNSTILE_SITE_KEY: 'site' })).toBeNull();
		expect(turnstileConfig(undefined)).toBeNull();
	});
});

describe('verifyTurnstile', () => {
	const real = { siteKey: 'site', secretKey: 'real-secret' };

	it('answers Cloudflare test secrets locally, and never accepts an empty token', async () => {
		const fetcher = vi.fn();
		expect(await verifyTurnstile({ siteKey: 'x', secretKey: TURNSTILE_TEST_SECRET_KEY }, { token: 'XXXX.DUMMY.TOKEN.XXXX' }, fetcher)).toBe(true);
		expect(await verifyTurnstile({ siteKey: 'x', secretKey: TURNSTILE_TEST_SECRET_KEY }, { token: '  ' }, fetcher)).toBe(false);
		expect(await verifyTurnstile({ siteKey: 'x', secretKey: TURNSTILE_TEST_FAIL_SECRET_KEY }, { token: 'XXXX.DUMMY.TOKEN.XXXX' }, fetcher)).toBe(false);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('posts token, secret and remote IP to siteverify and requires our action', async () => {
		const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
			const body = init.body as URLSearchParams;
			expect(body.get('secret')).toBe('real-secret');
			expect(body.get('response')).toBe('tok');
			expect(body.get('remoteip')).toBe('203.0.113.9');
			return new Response(JSON.stringify({ success: true, action: TURNSTILE_ACTION }));
		});
		expect(await verifyTurnstile(real, { token: 'tok', remoteIp: '203.0.113.9' }, fetcher)).toBe(true);
		expect(fetcher.mock.calls[0]?.[0]).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
	});

	it('fails closed on a failed check, another action, an HTTP error or a network error', async () => {
		const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
		expect(await verifyTurnstile(real, { token: 'tok' }, answer({ success: false }))).toBe(false);
		expect(await verifyTurnstile(real, { token: 'tok' }, answer({ success: true, action: 'login' }))).toBe(false);
		expect(await verifyTurnstile(real, { token: 'tok' }, answer({ success: true }, 500))).toBe(false);
		expect(await verifyTurnstile(real, { token: 'tok' }, vi.fn(async () => { throw new Error('offline'); }))).toBe(false);
	});
});
