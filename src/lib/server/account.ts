// The signed-in user's own profile: the interface/email language (one column on
// users, migration 0027; NULL = never chosen = Bahasa Indonesia) and email
// notification preferences (opt-outs in user_notification_optouts, migration 0030).

import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { LOCALES, LOCALE_COOKIE, LOCALE_NAMES, isLocale, userLocale } from '#lib/i18n.ts';
import { assertFormCsrf, assertSameOrigin, type LoginState } from '#lib/server/auth.ts';
import { exec } from '#lib/server/db.ts';
import { NOTIFICATION_CATEGORIES, optOutsOf, saveNotificationPreferences } from '#lib/server/notification_prefs.ts';
import { profilePayoutOf } from '#lib/server/claims/claimant.ts';

export async function accountPageData(login: LoginState, url: URL) {
	const [optOuts, payout] = await Promise.all([optOutsOf(login.db, login.user.id), profilePayoutOf(login)]);
	return {
		user: {
			name: login.user.name,
			email: login.user.email,
			isPlatformAdmin: login.user.is_platform_admin !== 0
		},
		language: userLocale(login.user.language),
		languages: LOCALES.map((code) => ({ code, name: LOCALE_NAMES[code] })),
		payout,
		notifications: NOTIFICATION_CATEGORIES.map((category) => ({ category, enabled: !optOuts.has(category) })),
		csrfToken: login.session.csrf,
		saved: url.searchParams.get('saved') === '1',
		notificationsSaved: url.searchParams.get('saved') === 'notifications'
	};
}

/** Saves the notification switches: every checked category is on, every other
 * is an opt-out (a plain form POST, so it works without JavaScript). */
export async function saveNotifications(event: Pick<RequestEvent, 'request' | 'url'>, login: LoginState): Promise<never> {
	assertSameOrigin(event.request, event.url);
	const form = await event.request.formData();
	assertFormCsrf(form.get('csrf_token'), login.session);
	const enabled = new Set(form.getAll('category').filter((value): value is string => typeof value === 'string'));
	await saveNotificationPreferences(login.db, login.user.id, enabled);
	throw redirect(303, '/account?saved=notifications#notifications');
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
