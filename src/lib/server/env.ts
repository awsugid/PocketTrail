// Deployment configuration contract, validated in one place for both the
// fetch and scheduled paths. Non-secret values live in wrangler.toml [vars];
// secrets are set in the Cloudflare dashboard (or `wrangler secret put`) and
// .dev.vars locally. Only names and problem categories ever leave this module:
// a value is never returned, logged or stored.

import { isTurnstileTestSecretKey, isTurnstileTestSiteKey } from './claims/turnstile';

/** Names of required non-secret variables (wrangler.toml [vars]). */
export const REQUIRED_VARS = ['APP_ORIGIN', 'EMAIL_DELIVERY_ENABLED'] as const;
/** Secrets needed in every non-local deployment. */
export const REQUIRED_SECRETS = ['SECRET_SESSION_KEY', 'GOOGLE_CLIENT_ID'] as const;
/** Secrets needed only while EMAIL_DELIVERY_ENABLED is "true". */
export const SMTP_SECRETS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USERNAME', 'SMTP_PASSWORD', 'SMTP_FROM'] as const;
/** Cloudflare Turnstile on the reimbursement claim form (src/lib/server/claims/turnstile.ts):
 * the public site key (a var) and the secret, both needed in every non-local deployment.
 * Without them claim submission answers 503; nothing else is affected, so they never block the cron. */
export const TURNSTILE_SITE_KEY_VAR = 'TURNSTILE_SITE_KEY';
export const TURNSTILE_SECRET = 'TURNSTILE_SECRET_KEY';

export interface ConfigEnv {
	APP_ORIGIN?: string;
	EMAIL_DELIVERY_ENABLED?: string;
	LOCAL_DEV?: string;
	SECRET_SESSION_KEY?: string;
	GOOGLE_CLIENT_ID?: string;
	SMTP_HOST?: string;
	SMTP_PORT?: string;
	SMTP_USERNAME?: string;
	SMTP_PASSWORD?: string;
	SMTP_FROM?: string;
	TURNSTILE_SITE_KEY?: string;
	TURNSTILE_SECRET_KEY?: string;
}

export interface ConfigIssue {
	/** Variable or secret name. Never a value. */
	name: string;
	kind: 'var' | 'secret';
	problem: 'missing' | 'invalid';
	/** Safe for logs, D1 and the UI. */
	message: string;
}

/** True for a bare http(s) origin: scheme+host[:port], no path, query or trailing slash. */
export function isHttpOrigin(value: string): boolean {
	try {
		const url = new URL(value);
		return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
	} catch {
		return false;
	}
}

const present = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/** Every configuration problem, non-secret variables first. Pure: no I/O. */
export function checkConfig(env: ConfigEnv): ConfigIssue[] {
	const issues: ConfigIssue[] = [];
	const add = (name: string, kind: ConfigIssue['kind'], problem: ConfigIssue['problem'], detail: string) =>
		issues.push({ name, kind, problem, message: `${name} ${problem === 'missing' ? 'missing' : `invalid (${detail})`}` });

	if (!present(env.APP_ORIGIN)) add('APP_ORIGIN', 'var', 'missing', '');
	else if (!isHttpOrigin(env.APP_ORIGIN as string)) add('APP_ORIGIN', 'var', 'invalid', 'must be an http(s) origin without a path or trailing slash');

	const delivery = env.EMAIL_DELIVERY_ENABLED;
	if (!present(delivery)) add('EMAIL_DELIVERY_ENABLED', 'var', 'missing', '');
	else if (delivery !== 'true' && delivery !== 'false') add('EMAIL_DELIVERY_ENABLED', 'var', 'invalid', 'must be "true" or "false"');

	// Secrets are supplied only by .dev.vars locally, where none are required.
	if (env.LOCAL_DEV !== 'true') {
		if (!present(env.SECRET_SESSION_KEY)) add('SECRET_SESSION_KEY', 'secret', 'missing', '');
		else if ((env.SECRET_SESSION_KEY as string).length < 32) add('SECRET_SESSION_KEY', 'secret', 'invalid', 'must be at least 32 characters');
		if (!present(env.GOOGLE_CLIENT_ID)) add('GOOGLE_CLIENT_ID', 'secret', 'missing', '');
		if (!present(env.TURNSTILE_SITE_KEY)) add(TURNSTILE_SITE_KEY_VAR, 'var', 'missing', '');
		else if (isTurnstileTestSiteKey(env.TURNSTILE_SITE_KEY as string)) add(TURNSTILE_SITE_KEY_VAR, 'var', 'invalid', 'a Cloudflare test key; use the widget\'s real site key');
		if (!present(env.TURNSTILE_SECRET_KEY)) add(TURNSTILE_SECRET, 'secret', 'missing', '');
		else if (isTurnstileTestSecretKey(env.TURNSTILE_SECRET_KEY as string)) add(TURNSTILE_SECRET, 'secret', 'invalid', 'a Cloudflare test key; use the widget\'s real secret');
	}
	if (delivery === 'true') {
		for (const name of SMTP_SECRETS) if (!present(env[name])) add(name, 'secret', 'missing', '');
	}
	return issues;
}

/** Problems that stop the scheduled digest: only the required vars (origin, delivery flag) matter to it. */
export const blocksScheduled = (issue: ConfigIssue): boolean => (REQUIRED_VARS as readonly string[]).includes(issue.name);

/** One-line summary for logs, D1 `reason` and the UI. */
export function describeIssues(issues: readonly ConfigIssue[]): string {
	return `Configuration problem: ${issues.map((issue) => issue.message).join('; ')}`;
}

let reported = false;

/** Log configuration problems loudly, once per isolate, and never throw: an
 * ordinary page load must keep working with a partial configuration. */
export function reportConfig(env: ConfigEnv, where: 'fetch' | 'scheduled' = 'fetch'): ConfigIssue[] {
	let issues: ConfigIssue[] = [];
	try {
		issues = checkConfig(env);
	} catch {
		return issues;
	}
	if (issues.length > 0 && (where === 'scheduled' || !reported)) {
		reported = true;
		console.error(`CONFIGURATION ERROR (${where}): ${describeIssues(issues)}`);
	}
	return issues;
}

/** Test seam: forget that fetch-path problems were already logged. */
export function resetConfigReport(): void {
	reported = false;
}
