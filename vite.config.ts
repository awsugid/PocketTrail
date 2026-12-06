import adapter from '@sveltejs/adapter-cloudflare';
import { rename, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { compile } from '@inlang/paraglide-js';

const cloudflare = adapter({ config: 'wrangler.toml' });
const adapt = cloudflare.adapt.bind(cloudflare);
cloudflare.adapt = async (builder) => {
	await adapt(builder);
	const dir = `${builder.getBuildDirectory('cloudflare')}/worker`;
	// The adapter disables Wrangler bundling, so compile the scheduled entry here.
	// The digest emails it sends use Paraglide messages; the Vite plugin leaves
	// src/lib/paraglide pointing at its virtual modules, so give this bundle a
	// standalone compile of the same messages.
	const paraglideOut = '.svelte-kit/paraglide-scheduled';
	await compile({ ...paraglideOptions, outdir: `./${paraglideOut}` });
	await build({
		plugins: [{
			name: 'standalone-paraglide',
			setup(b) {
				b.onResolve({ filter: /^#lib\/paraglide\// }, (args) => ({ path: `${process.cwd()}/${paraglideOut}/${args.path.slice('#lib/paraglide/'.length)}` }));
			}
		}],
		entryPoints: ['src/lib/server/scheduled.ts'],
		outfile: `${dir}/scheduled.js`,
		bundle: true,
		format: 'esm',
		platform: 'neutral',
		external: ['cloudflare:*', 'node:*']
	});
	await rename(`${dir}/index.js`, `${dir}/fetch.js`);
	await writeFile(`${dir}/index.js`, `import app from './fetch.js';
import { runScheduled } from './scheduled.js';
export default { ...app, scheduled(_controller, env, ctx) { ctx.waitUntil(runScheduled(env)); } };
`);
};
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { paraglideOptions } from './paraglide.config.mjs';

export default defineConfig({
	plugins: [
		tailwindcss(),
		// Compiles messages/*.json to tree-shakable functions at build time: no
		// file access at runtime, so it is safe on Workers.
		paraglideVitePlugin(paraglideOptions),
		sveltekit({
			preprocess: vitePreprocess(),
			// One app deployment: server rendering on Cloudflare Workers, bindings
			// resolved through this directory's wrangler.toml only.
			adapter: cloudflare,

			// hooks.server.ts enforces the same strict form-origin gate, except the
			// non-cookie OAuth token exchange (PKCE), which runs before route resolve.
			csrf: {
				// The hook rejects cross-origin forms before resolve; OAuth uses PKCE.
				trustedOrigins: ['*']
			}
		})
	],
	build: {
		// Provided by the Workers runtime (SMTP over TCP sockets); never bundled.
		rolldownOptions: { external: ['cloudflare:sockets', 'cloudflare:workers'] }
	}
});
