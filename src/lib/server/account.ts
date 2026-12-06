// The signed-in user's own profile: today the interface/email language.
// One column on users (migration 0027); NULL = never chosen = Bahasa Indonesia.

import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { LOCALES, LOCALE_COOKIE, LOCALE_NAMES, isLocale, userLocale } from '#lib/i18n.ts';
import { assertFormCsrf, assertSameOrigin, type LoginState } from '#lib/server/auth.ts';
import { exec } from '#lib/server/db.ts';

export function accountPageData(login: LoginState, url: URL) {
	return {
		user: {
			name: login.user.name,
			email: login.user.email,
			isPlatformAdmin: login.user.is_platform_admin !== 0
		},
		language: userLocale(login.user.language),
		languages: LOCALES.map((code) => ({ code, name: LOCALE_NAMES[code] })),
		csrfToken: login.session.csrf,
		saved: url.searchParams.get('saved') === '1'
	};
}

/** Saves the chosen language, refreshes the sign-in-page cookie to match, and
 * returns to the profile (a full page load, so the new language shows at once). */
export async function saveLanguage(event: Pick<RequestEvent, 'request' | 'url' | 'cookies'>, login: LoginState): Promise<never> {
	assertSameOrigin(event.request, event.url);
	const form = await event.request.formData();
	assertFormCsrf(form.get('csrf_token'), login.session);
	const language = form.get('language');
	// Server-side whitelist; the column's CHECK constraint is the backstop.
	if (!isLocale(language)) throw error(400, 'Unsupported language.');
	await exec(login.db, 'UPDATE users SET language = ?1 WHERE id = ?2', [language, login.user.id]);
	event.cookies.set(LOCALE_COOKIE, language, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: event.url.protocol === 'https:',
		maxAge: 365 * 24 * 3600
	});
	throw redirect(303, '/account?saved=1');
}
