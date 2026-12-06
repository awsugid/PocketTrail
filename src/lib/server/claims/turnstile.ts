// Cloudflare Turnstile on the claim form (plan §3.10, ADR 0012 §7): the widget on
// /reimburse/baru and the revise form, verified here with siteverify before a
// claim is stored. Fails closed: no secret in a deployment, a network error or
// an unexpected answer all mean "not verified".
//
// Config: TURNSTILE_SITE_KEY (public, rendered into the page) and
// TURNSTILE_SECRET_KEY (secret). Local development and the e2e harness fall back
// to Cloudflare's documented always-pass test keys; env.ts reports a missing key,
// or a test key, in any deployment.

/** Cloudflare's documented test keys (https://developers.cloudflare.com/turnstile/troubleshooting/testing/). */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';
export const TURNSTILE_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA';
export const TURNSTILE_TEST_FAIL_SECRET_KEY = '2x0000000000000000000000000000000AA';
const TEST_SITE_KEYS = ['1x00000000000000000000AA', '2x00000000000000000000AB', '1x00000000000000000000BB', '2x00000000000000000000BB', '3x00000000000000000000FF'];
const TEST_SECRET_KEYS = [TURNSTILE_TEST_SECRET_KEY, TURNSTILE_TEST_FAIL_SECRET_KEY, '3x0000000000000000000000000000000AA'];

export const isTurnstileTestSiteKey = (key: string): boolean => TEST_SITE_KEYS.includes(key.trim());
export const isTurnstileTestSecretKey = (key: string): boolean => TEST_SECRET_KEYS.includes(key.trim());

/** The `action` the widget is rendered with and siteverify must echo back. */
export const TURNSTILE_ACTION = 'claim_submit';
/** The form field the token is posted in (Turnstile's own default name). */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileEnv {
	TURNSTILE_SITE_KEY?: string;
	TURNSTILE_SECRET_KEY?: string;
	LOCAL_DEV?: string;
}

export interface TurnstileConfig {
	siteKey: string;
	secretKey: string;
}

const value = (text: string | undefined): string => (typeof text === 'string' ? text.trim() : '');

/**
 * The keys to use, or null when the form cannot be protected (a deployment
 * without both keys): the page then says the form is unavailable and the action
 * answers 503, never skipping verification. Locally, missing keys fall back to the test keys.
 */
export function turnstileConfig(env: TurnstileEnv | undefined): TurnstileConfig | null {
	const siteKey = value(env?.TURNSTILE_SITE_KEY);
	const secretKey = value(env?.TURNSTILE_SECRET_KEY);
	if (siteKey !== '' && secretKey !== '') return { siteKey, secretKey };
	if (env?.LOCAL_DEV === 'true') return { siteKey: siteKey || TURNSTILE_TEST_SITE_KEY, secretKey: secretKey || TURNSTILE_TEST_SECRET_KEY };
	return null;
}

export interface TurnstileCheck {
	token: string;
	/** `CF-Connecting-IP`, when present. */
	remoteIp?: string | null;
	/** Lets a retried request be recognised by Cloudflare as the same check. */
	idempotencyKey?: string;
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Verifies a widget token server-side. Cloudflare's test secrets answer locally
 * exactly as siteverify documents them (always pass for any token, always fail),
 * so local runs and e2e need no network; every other secret goes to siteverify,
 * and the answer must be a success for our action.
 */
export async function verifyTurnstile(config: TurnstileConfig, check: TurnstileCheck, fetcher: Fetcher = fetch): Promise<boolean> {
	const token = check.token.trim();
	// Real tokens are at most 2048 characters (Cloudflare docs).
	if (token === '' || token.length > 2048) return false;
	if (config.secretKey === TURNSTILE_TEST_SECRET_KEY) return true;
	if (config.secretKey === TURNSTILE_TEST_FAIL_SECRET_KEY) return false;
	const body = new URLSearchParams({ secret: config.secretKey, response: token });
	if (check.remoteIp) body.set('remoteip', check.remoteIp);
	if (check.idempotencyKey) body.set('idempotency_key', check.idempotencyKey);
	try {
		const response = await fetcher(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(8000) });
		if (!response.ok) return false;
		const result = (await response.json()) as { success?: unknown; action?: unknown };
		return result.success === true && (result.action === undefined || result.action === TURNSTILE_ACTION);
	} catch {
		return false;
	}
}
