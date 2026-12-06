// Request locale: who is reading decides the language, never the URL.
// The pure rule is `resolveLocale` (#lib/i18n.ts); this module gathers its
// inputs for a request (session → users.language, cookie, Accept-Language),
// hands the result to Paraglide, and stamps <html lang>.
//
// Never throws: a missing signing key, a bad cookie or an unavailable database
// all fall back to the default locale, so language can never take a page down.

import type { RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { BASE_LOCALE, LOCALE_COOKIE, isLocale, resolveLocale, type Locale } from '#lib/i18n.ts';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { defineCustomServerStrategy } from '#lib/paraglide/runtime.js';
import { appConfig, bindings, sessionOf } from '#lib/server/auth.ts';
import { qOne } from '#lib/server/db.ts';

/** Locale chosen per request by `localeHandle`, read back by the Paraglide
 * strategy. Keyed by the Request object, so concurrent requests never mix. */
const chosen = new WeakMap<Request, Locale>();
defineCustomServerStrategy('custom-account', { getLocale: (request) => (request ? chosen.get(request) : undefined) });

/** Machine endpoints that are never localized (MCP and OAuth token output stay
 * English; the logo route is an image). They skip the user lookup entirely. */
const UNLOCALIZED = /^\/(mcp|healthz|org-logo)(\/|$)|^\/oauth\/token$/;

export async function localeOf(event: RequestEvent): Promise<{ locale: Locale; signedIn: boolean }> {
	const cookie = event.cookies.get(LOCALE_COOKIE);
	const acceptLanguage = event.request.headers.get('accept-language');
	try {
		const config = appConfig(event.platform);
		const session = await sessionOf(event, config);
		// The pre-auth challenge session of the login page is not a sign-in.
		if (session && !session.uid.startsWith('preauth:')) {
			const row = await qOne<{ language: string | null }>(bindings(event.platform).DB, 'SELECT language FROM users WHERE id = ?1', [session.uid]);
			if (row) return { locale: resolveLocale({ signedIn: true, userLanguage: row.language }), signedIn: true };
		}
	} catch {
		// Fall through to the signed-out rule.
	}
	return { locale: resolveLocale({ signedIn: false, cookie, acceptLanguage }), signedIn: false };
}

const COOKIE_MAX_AGE_SECS = 365 * 24 * 3600;

/** SvelteKit handle: resolves the locale, remembers it in a cookie for the
 * sign-in pages, and runs the rest of the request inside Paraglide's request
 * context with `<html lang>` filled in (`%lang%` in src/app.html). */
export const localeHandle: Handle = async ({ event, resolve }) => {
	if (UNLOCALIZED.test(event.url.pathname)) return resolve(event);
	const { locale, signedIn } = await localeOf(event);
	if (signedIn && event.cookies.get(LOCALE_COOKIE) !== locale) {
		event.cookies.set(LOCALE_COOKIE, locale, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: event.url.protocol === 'https:',
			maxAge: COOKIE_MAX_AGE_SECS
		});
	}
	chosen.set(event.request, locale);
	return paraglideMiddleware(event.request, () =>
		resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%lang%', isLocale(locale) ? locale : BASE_LOCALE)
		})
	);
};
