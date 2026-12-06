// Locale vocabulary and the pure resolution rule for the whole app. No
// Paraglide, SvelteKit or Cloudflare imports: this runs in the browser, the
// Worker, the cron entry and plain-Node unit tests alike.
//
// Locales: `id` (Bahasa Indonesia, the default) and `en`. Keep in step with
// project.inlang/settings.json. Routes carry no locale prefix.

export const LOCALES = ['id', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** The default for everyone who has not chosen otherwise. */
export const BASE_LOCALE: Locale = 'id';

/** Remembers the last resolved locale for pages seen before sign-in. */
export const LOCALE_COOKIE = 'pt_locale';

/** Language names shown in the language switch: each in its own language, so
 * they are never translated (a reader must find their own language). */
export const LOCALE_NAMES: Record<Locale, string> = {
	id: 'Bahasa Indonesia',
	en: 'English'
};

export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Best supported locale named by an Accept-Language header, or `null`.
 * Highest q first; the primary subtag decides (`en-GB` → `en`; the legacy
 * Indonesian code `in` → `id`); `q=0` entries are ignored. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
	if (!header) return null;
	const ranked = header
		.split(',')
		.map((part, index) => {
			const [range = '', ...params] = part.trim().split(';');
			const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
			const weight = q ? Number(q.slice(2)) : 1;
			return { tag: range.trim().toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, index };
		})
		.filter((entry) => entry.tag !== '' && entry.weight > 0)
		.sort((a, b) => b.weight - a.weight || a.index - b.index);
	for (const { tag } of ranked) {
		const primary = tag.split('-')[0];
		if (primary === 'in') return 'id';
		if (isLocale(primary)) return primary;
	}
	return null;
}

/** The locale a user's saved `users.language` stands for: the value itself, or
 * the default when they never chose (NULL) or the stored value is unknown. */
export function userLocale(language: string | null | undefined): Locale {
	return isLocale(language) ? language : BASE_LOCALE;
}

export interface LocaleInputs {
	/** The request carries a valid, non-pre-auth session. */
	signedIn: boolean;
	/** `users.language` of the signed-in user (null/unknown = no saved choice). */
	userLanguage?: string | null;
	/** Value of the LOCALE_COOKIE cookie, if any. */
	cookie?: string | null;
	/** Raw Accept-Language header, if any. */
	acceptLanguage?: string | null;
}

/** Which locale a request is rendered in:
 *  - signed in: the user's saved language, otherwise the default `id`
 *    (cookie and browser language are deliberately ignored);
 *  - signed out (login, invitations, errors): the cookie, then Accept-Language,
 *    then the default `id`. */
export function resolveLocale(input: LocaleInputs): Locale {
	if (input.signedIn) return userLocale(input.userLanguage);
	if (isLocale(input.cookie)) return input.cookie;
	return localeFromAcceptLanguage(input.acceptLanguage) ?? BASE_LOCALE;
}
