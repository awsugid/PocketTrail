// One place for the Paraglide compiler options: the Vite plugin (vite.config.ts)
// and the standalone compile used by `npm run check` (scripts/paraglide-compile.mjs)
// must emit the same runtime, or the type check and the build would disagree.
/** @type {import('@inlang/paraglide-js').CompilerOptions} */
export const paraglideOptions = {
	project: './project.inlang',
	outdir: './src/lib/paraglide',
	emitTsDeclarations: true,
	// No URL prefixes and no cookie/Accept-Language here: the request locale is
	// resolved in src/lib/server/locale.ts (saved preference, cookie, header) and
	// handed to Paraglide through this custom strategy. See docs/i18n.md.
	strategy: ['custom-account', 'baseLocale']
};
