import { describe, expect, it } from 'vitest';
import { returnPageName, safeReturnPath } from '#lib/return_path.ts';
import { loginNotice, takeReturn, withoutInviteToken, RETURN_COOKIE, INVITE_COOKIE } from '#lib/server/sign_in.ts';

describe('safeReturnPath', () => {
	it('keeps same-origin deep links, invitation and consent paths with their query', () => {
		expect(safeReturnPath('/org/demo-jakarta/transactions/12')).toBe('/org/demo-jakarta/transactions/12');
		expect(safeReturnPath('/org/demo-jakarta/transactions?status=action')).toBe('/org/demo-jakarta/transactions?status=action');
		expect(safeReturnPath('/invitations/accept?token=abc123')).toBe('/invitations/accept?token=abc123');
		expect(safeReturnPath('/oauth/authorize?client_id=x&state=y')).toBe('/oauth/authorize?client_id=x&state=y');
	});

	it('rejects anything that could leave the site or loop', () => {
		for (const bad of [
			'https://evil.example/', '//evil.example/path', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)',
			'evil.example', '', '/', '/login', '/login?notice=expired', '/logout', '/a b', '/a\nb', '/%0d%0aSet-Cookie:x',
			'/org/x/__data.json', '/../login', '/org/x/../../login', `/${'a'.repeat(4000)}`, 42, null, undefined
		]) {
			const result = safeReturnPath(bad);
			expect(result === null || (typeof result === 'string' && result.startsWith('/') && !result.startsWith('//') && !result.startsWith('/login')), String(bad)).toBe(true);
			if (typeof bad !== 'string' || !bad.startsWith('/%')) expect(result, String(bad)).toBeNull();
		}
	});

	it('normalises dot segments before deciding', () => {
		expect(safeReturnPath('/org/x/./transactions')).toBe('/org/x/transactions');
		expect(safeReturnPath('/org/x/../orgs')).toBe('/org/orgs');
	});
});

describe('returnPageName', () => {
	it('names the page with a fixed label, never organization or record data', () => {
		expect(returnPageName('/org/aws-user-group-indonesia/transactions')).toBe('the Ledger page');
		expect(returnPageName('/org/aws-user-group-indonesia/transactions/42')).toBe('the transaction');
		expect(returnPageName('/org/aws-user-group-indonesia/purposes/7')).toBe('the purpose');
		expect(returnPageName('/org/aws-user-group-indonesia/actions')).toBe('the My work page');
		expect(returnPageName('/org/aws-user-group-indonesia')).toBe('your organization');
		expect(returnPageName('/org/aws-user-group-indonesia/settings/people')).toBe('the Settings page');
		expect(returnPageName('/invitations/accept?token=secret')).toBe('your invitation');
		expect(returnPageName('/orgs')).toBe('the Organizations page');
		expect(returnPageName('/reimburse/12')).toBe('your reimbursement claims');
		expect(returnPageName(null)).toBeNull();
		for (const path of ['/org/aws-user-group-indonesia/transactions/42', '/org/aws-user-group-indonesia/unknown']) {
			expect(returnPageName(path)).not.toMatch(/aws|indonesia|42/i);
		}
	});
});

function fakeCookies(initial: Record<string, string> = {}) {
	const jar = new Map(Object.entries(initial));
	const set: Array<{ name: string; value: string; path?: string }> = [];
	return {
		jar,
		set,
		get: (name: string) => jar.get(name),
		set_: null,
		cookies: {
			get: (name: string) => jar.get(name),
			set: (name: string, value: string, options: { path?: string }) => {
				jar.set(name, value);
				set.push({ name, value, path: options.path });
			},
			delete: (name: string) => {
				jar.delete(name);
			}
		} as never
	};
}

describe('resuming after sign-in', () => {
	const url = new URL('https://pocket.example.test/login');

	it('prefers a valid explicit path, then the remembered cookie, else the landing page', () => {
		const a = fakeCookies({ [RETURN_COOKIE]: '/org/x/transactions/3' });
		expect(takeReturn({ cookies: a.cookies, url }, '/org/x/purposes')).toBe('/org/x/purposes');
		expect(a.jar.has(RETURN_COOKIE)).toBe(false);
		const b = fakeCookies({ [RETURN_COOKIE]: '/org/x/transactions/3' });
		expect(takeReturn({ cookies: b.cookies, url }, 'https://evil.example/')).toBe('/org/x/transactions/3');
		const c = fakeCookies({ [RETURN_COOKIE]: '//evil.example' });
		expect(takeReturn({ cookies: c.cookies, url })).toBe('/');
	});

	it('moves an invitation token into its own cookie instead of the redirect', () => {
		const jar = fakeCookies();
		expect(withoutInviteToken({ cookies: jar.cookies, url }, '/invitations/accept?token=secret-token')).toBe('/invitations/accept');
		expect(jar.set).toContainEqual({ name: INVITE_COOKIE, value: 'secret-token', path: '/invitations' });
		const resumed = fakeCookies({ [RETURN_COOKIE]: '/invitations/accept?token=secret-token' });
		expect(takeReturn({ cookies: resumed.cookies, url })).toBe('/invitations/accept');
	});

	it('accepts only the known login notices', () => {
		expect(loginNotice('expired')).toBe('expired');
		expect(loginNotice('signed-out')).toBe('signed-out');
		expect(loginNotice('<script>')).toBeNull();
		expect(loginNotice(null)).toBeNull();
	});
});
