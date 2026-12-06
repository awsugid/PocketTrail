import { describe, expect, it } from 'vitest';
import { BASE_LOCALE, isLocale, localeFromAcceptLanguage, resolveLocale, userLocale } from '#lib/i18n.ts';

describe('resolveLocale', () => {
	it('uses the saved preference of a signed-in user, ignoring cookie and browser', () => {
		expect(resolveLocale({ signedIn: true, userLanguage: 'en', cookie: 'id', acceptLanguage: 'id' })).toBe('en');
		expect(resolveLocale({ signedIn: true, userLanguage: 'id', cookie: 'en', acceptLanguage: 'en' })).toBe('id');
	});

	it('defaults a signed-in user without a (valid) preference to Bahasa Indonesia', () => {
		expect(resolveLocale({ signedIn: true, userLanguage: null, cookie: 'en', acceptLanguage: 'en-US' })).toBe('id');
		expect(resolveLocale({ signedIn: true, userLanguage: 'fr' })).toBe('id');
		expect(resolveLocale({ signedIn: true })).toBe('id');
	});

	it('uses the cookie, then Accept-Language, then the default before sign-in', () => {
		expect(resolveLocale({ signedIn: false, cookie: 'en', acceptLanguage: 'id' })).toBe('en');
		expect(resolveLocale({ signedIn: false, cookie: 'xx', acceptLanguage: 'en-GB,en;q=0.8' })).toBe('en');
		expect(resolveLocale({ signedIn: false, acceptLanguage: 'fr-FR,fr;q=0.9' })).toBe('id');
		expect(resolveLocale({ signedIn: false })).toBe(BASE_LOCALE);
		expect(BASE_LOCALE).toBe('id');
	});

	it('never lets a stored user language leak into a signed-out request', () => {
		expect(resolveLocale({ signedIn: false, userLanguage: 'en' })).toBe('id');
	});
});

describe('localeFromAcceptLanguage', () => {
	it('honours q values and order', () => {
		expect(localeFromAcceptLanguage('en;q=0.5, id;q=0.9')).toBe('id');
		expect(localeFromAcceptLanguage('fr, en-US;q=0.8, id;q=0.7')).toBe('en');
		expect(localeFromAcceptLanguage('id-ID, en;q=0.9')).toBe('id');
	});

	it('maps the legacy Indonesian code and skips q=0 and unsupported tags', () => {
		expect(localeFromAcceptLanguage('in')).toBe('id');
		expect(localeFromAcceptLanguage('en;q=0, de')).toBeNull();
		expect(localeFromAcceptLanguage('*')).toBeNull();
		expect(localeFromAcceptLanguage('')).toBeNull();
		expect(localeFromAcceptLanguage(null)).toBeNull();
	});
});

describe('isLocale', () => {
	it('accepts exactly the supported locales', () => {
		expect(isLocale('id')).toBe(true);
		expect(isLocale('en')).toBe(true);
		expect(isLocale('en-US')).toBe(false);
		expect(isLocale(undefined)).toBe(false);
	});
});

describe('userLocale', () => {
	it('maps a saved language to a locale and anything else to the default', () => {
		expect(userLocale('en')).toBe('en');
		expect(userLocale('id')).toBe('id');
		expect(userLocale(null)).toBe('id');
		expect(userLocale(undefined)).toBe('id');
		expect(userLocale('de')).toBe('id');
	});
});
