import { defineCustomClientStrategy } from '#lib/paraglide/runtime.js';

// The server renders <html lang> from the resolved locale (src/lib/server/locale.ts);
// in the browser that attribute is the single source of the locale for message calls.
// Changing language is a full page load, so there is no setLocale.
defineCustomClientStrategy('custom-account', {
	getLocale: () => document.documentElement.lang,
	setLocale: () => {}
});
