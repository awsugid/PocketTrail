import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { blocksScheduled, checkConfig, describeIssues, isHttpOrigin, reportConfig, resetConfigReport, type ConfigEnv } from '#lib/server/env.ts';
import { TURNSTILE_TEST_SECRET_KEY, TURNSTILE_TEST_SITE_KEY } from '#lib/server/claims/turnstile.ts';

const good: ConfigEnv = {
	APP_ORIGIN: 'https://pocket.example.test',
	EMAIL_DELIVERY_ENABLED: 'true',
	SECRET_SESSION_KEY: 'k'.repeat(32),
	GOOGLE_CLIENT_ID: 'client-id',
	SMTP_HOST: 'mail.example.test',
	SMTP_PORT: '587',
	SMTP_USERNAME: 'user',
	SMTP_PASSWORD: 'pass',
	SMTP_FROM: 'from@example.test',
	TURNSTILE_SITE_KEY: '0x4AAAAAAAexample',
	TURNSTILE_SECRET_KEY: '0x4AAAAAAAexample-secret'
};
const names = (env: ConfigEnv) => checkConfig(env).map((issue) => `${issue.name}:${issue.problem}`);

beforeEach(() => resetConfigReport());

it('accepts a complete production configuration', () => {
	expect(checkConfig(good)).toEqual([]);
});

it('requires APP_ORIGIN to be a bare http(s) origin', () => {
	expect(names({ ...good, APP_ORIGIN: undefined })).toEqual(['APP_ORIGIN:missing']);
	expect(names({ ...good, APP_ORIGIN: '  ' })).toEqual(['APP_ORIGIN:missing']);
	for (const bad of ['pocket.example.test', 'ftp://x.test', 'https://x.test/', 'https://x.test/app', 'not a url']) {
		expect(names({ ...good, APP_ORIGIN: bad })).toEqual(['APP_ORIGIN:invalid']);
	}
	expect(isHttpOrigin('http://localhost:8787')).toBe(true);
});

it('requires EMAIL_DELIVERY_ENABLED to be exactly "true" or "false"', () => {
	expect(names({ ...good, EMAIL_DELIVERY_ENABLED: undefined })).toEqual(['EMAIL_DELIVERY_ENABLED:missing']);
	expect(names({ ...good, EMAIL_DELIVERY_ENABLED: 'yes' })).toEqual(['EMAIL_DELIVERY_ENABLED:invalid']);
	expect(checkConfig({ ...good, EMAIL_DELIVERY_ENABLED: 'false', SMTP_HOST: undefined, SMTP_PASSWORD: undefined })).toEqual([]);
});

it('requires secrets by name, SMTP ones only while delivery is on', () => {
	expect(names({ ...good, SECRET_SESSION_KEY: 'short', GOOGLE_CLIENT_ID: '' })).toEqual([
		'SECRET_SESSION_KEY:invalid',
		'GOOGLE_CLIENT_ID:missing'
	]);
	expect(names({ ...good, SMTP_PASSWORD: undefined, SMTP_FROM: ' ' })).toEqual(['SMTP_PASSWORD:missing', 'SMTP_FROM:missing']);
});

it('requires real Turnstile keys in a deployment, without blocking the scheduled digest', () => {
	expect(names({ ...good, TURNSTILE_SITE_KEY: undefined, TURNSTILE_SECRET_KEY: ' ' })).toEqual(['TURNSTILE_SITE_KEY:missing', 'TURNSTILE_SECRET_KEY:missing']);
	expect(names({ ...good, TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY, TURNSTILE_SECRET_KEY: TURNSTILE_TEST_SECRET_KEY })).toEqual(['TURNSTILE_SITE_KEY:invalid', 'TURNSTILE_SECRET_KEY:invalid']);
	expect(checkConfig({ ...good, TURNSTILE_SITE_KEY: undefined }).filter(blocksScheduled)).toEqual([]);
	expect(checkConfig({ ...good, APP_ORIGIN: undefined }).filter(blocksScheduled).map((issue) => issue.name)).toEqual(['APP_ORIGIN']);
});

it('does not require secrets in local development', () => {
	expect(checkConfig({ APP_ORIGIN: 'http://localhost:8787', EMAIL_DELIVERY_ENABLED: 'false', LOCAL_DEV: 'true' })).toEqual([]);
});

it('never puts a value into an issue message', () => {
	const text = describeIssues(checkConfig({ ...good, APP_ORIGIN: 'https://secret-host.test/path', SECRET_SESSION_KEY: 'topsecret' }));
	expect(text).toContain('APP_ORIGIN invalid');
	expect(text).not.toContain('secret-host');
	expect(text).not.toContain('topsecret');
});

it('logs loudly without throwing, once per isolate on the fetch path', () => {
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const env = { ...good, APP_ORIGIN: undefined };
	expect(reportConfig(env)).toHaveLength(1);
	reportConfig(env);
	expect(error).toHaveBeenCalledTimes(1);
	expect(error.mock.calls[0]?.[0]).toMatch(/CONFIGURATION ERROR.*APP_ORIGIN missing/);
	reportConfig(env, 'scheduled');
	expect(error).toHaveBeenCalledTimes(2);
	expect(() => reportConfig(undefined as unknown as ConfigEnv)).not.toThrow();
	error.mockRestore();
});

it('wrangler.toml carries the required non-secret vars and the digest cron', () => {
	const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
	const vars = toml.slice(toml.indexOf('[vars]'), toml.indexOf('[assets]'));
	expect(vars).toMatch(/^APP_ORIGIN = "https?:\/\/[^"/]+"$/m);
	expect(vars).toMatch(/^EMAIL_DELIVERY_ENABLED = "(true|false)"$/m);
	expect(toml).toMatch(/crons = \["0 1 \* \* \*"\]/);
});
