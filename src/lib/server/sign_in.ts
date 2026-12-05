// Sign-in plumbing shared by the login page, the invitation page and the
// request guards: the pre-authentication challenge, the return path that
// survives sign-in, and the login notices.
//
// The return path lives in a short-lived HttpOnly cookie, never in a query
// string, so invitation tokens and OAuth state stay out of URLs and logs.
// Resuming an invitation link moves its token into its own cookie scoped to
// /invitations, so no redirect ever carries the token either.

import type { Cookies } from '@sveltejs/kit';
import { safeReturnPath } from '#lib/return_path.ts';
import { nowSecs } from './db';
import { SESSION_COOKIE, encodeCookie, newSession } from './session';
import { sessionCookieOptions } from './session';

export const RETURN_COOKIE = 'pt_return';
export const INVITE_COOKIE = 'pt_invite';
/** How long a remembered destination waits for sign-in. */
const RETURN_TTL_SECS = 30 * 60;

export const LOGIN_NOTICES = ['expired', 'signed-out', 'google-failed', 'retry'] as const;
export type LoginNotice = (typeof LOGIN_NOTICES)[number];

export function loginNotice(raw: string | null): LoginNotice | null {
	return (LOGIN_NOTICES as readonly string[]).includes(raw ?? '') ? (raw as LoginNotice) : null;
}

function cookieOptions(url: URL, path = '/') {
	return { path, httpOnly: true, sameSite: 'lax' as const, secure: url.protocol === 'https:', maxAge: RETURN_TTL_SECS };
}

/** Remember a GET page the visitor could not open yet, if it is a safe path. */
export function rememberReturn(event: { cookies: Cookies; url: URL; request: Request }): void {
	if (event.request.method !== 'GET') return;
	const path = safeReturnPath(`${event.url.pathname}${event.url.search}`);
	if (path) event.cookies.set(RETURN_COOKIE, path, cookieOptions(event.url));
}

/** Remember an explicit destination (switch account keeps the invitation). */
export function rememberPath(event: { cookies: Cookies; url: URL }, raw: unknown): boolean {
	const path = safeReturnPath(raw);
	if (path) event.cookies.set(RETURN_COOKIE, path, cookieOptions(event.url));
	return path !== null;
}

/** The remembered destination, without consuming it. */
export function pendingReturn(cookies: Cookies): string | null {
	return safeReturnPath(cookies.get(RETURN_COOKIE));
}

/**
 * Where to go once signed in: an explicit form value first, then the
 * remembered cookie, else `/`. Consumes the cookie. An invitation link's
 * token moves into the invitation cookie so the redirect never carries it.
 */
export function takeReturn(event: { cookies: Cookies; url: URL }, explicit?: unknown): string {
	const path = safeReturnPath(explicit) ?? pendingReturn(event.cookies);
	event.cookies.delete(RETURN_COOKIE, { path: '/' });
	if (!path) return '/';
	return withoutInviteToken(event, path);
}

/** Moves `/invitations/accept?token=…` into the invitation cookie. */
export function withoutInviteToken(event: { cookies: Cookies; url: URL }, path: string): string {
	const url = new URL(path, 'http://return.invalid');
	const token = url.pathname === '/invitations/accept' ? url.searchParams.get('token') : null;
	if (!token) return path;
	event.cookies.set(INVITE_COOKIE, token, cookieOptions(event.url, '/invitations'));
	return '/invitations/accept';
}

function randomHex(bytes: number): string {
	const buffer = new Uint8Array(bytes);
	crypto.getRandomValues(buffer);
	return Array.from(buffer, (value) => value.toString(16).padStart(2, '0')).join('');
}

/**
 * Opens a short-lived pre-authentication session whose CSRF token the sign-in
 * form returns and which doubles as the Google ID-token nonce.
 */
export async function startChallenge(event: { cookies: Cookies; url: URL }, secret: string): Promise<string> {
	const challenge = await newSession(secret, `preauth:${randomHex(32)}`, nowSecs());
	event.cookies.set(SESSION_COOKIE, await encodeCookie(secret, challenge), sessionCookieOptions(event.url.protocol === 'https:'));
	return challenge.csrf;
}
