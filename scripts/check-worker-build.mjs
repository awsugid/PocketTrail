// Post-build smoke check (run after `npm run build`, before migrations/deploy).
// The cron job once silently never ran because the built worker exported only
// `fetch`. This loads the generated worker the way the runtime would and fails
// loudly unless it exports both handlers and the build carries the cron trigger
// and required non-secret vars.
//
//   npm run build && node scripts/check-worker-build.mjs

import { build } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(new URL('..', import.meta.url).pathname);
const workerDir = join(root, '.svelte-kit/cloudflare/worker');
const failures = [];
const fail = (message) => failures.push(message);

for (const file of ['index.js', 'fetch.js', 'scheduled.js', 'wrangler.json']) {
	if (!existsSync(join(workerDir, file))) fail(`missing build output ${file} (run \`npm run build\` first)`);
}

if (failures.length === 0) {
	// 1. The worker module exports both handlers. Cloudflare-only modules are
	// stubbed so the real bundle can be evaluated in Node.
	const tmp = mkdtempSync(join(tmpdir(), 'pt-worker-check-'));
	try {
		const out = join(tmp, 'worker.mjs');
		await build({
			entryPoints: [join(workerDir, 'index.js')],
			outfile: out,
			bundle: true,
			format: 'esm',
			platform: 'node',
			logLevel: 'silent',
			plugins: [{
				name: 'cloudflare-stubs',
				setup(b) {
					b.onResolve({ filter: /^cloudflare:/ }, (args) => ({ path: args.path, namespace: 'cf-stub' }));
					b.onLoad({ filter: /.*/, namespace: 'cf-stub' }, () => ({
						contents: 'export const env = {}; export const waitUntil = () => {}; export const connect = () => { throw new Error("stub"); };',
						loader: 'js'
					}));
				}
			}]
		});
		const worker = (await import(pathToFileURL(out).href)).default;
		for (const handler of ['fetch', 'scheduled']) {
			if (typeof worker?.[handler] !== 'function') fail(`built worker does not export a "${handler}" handler`);
		}
	} catch (cause) {
		fail(`built worker could not be loaded: ${cause instanceof Error ? cause.message : cause}`);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}

	// 2. The generated wrangler config carries the trigger and required vars.
	const config = JSON.parse(readFileSync(join(workerDir, 'wrangler.json'), 'utf8'));
	const crons = config.triggers?.crons ?? [];
	if (crons.length === 0) fail('built wrangler config has no cron trigger (triggers.crons is empty)');
	const source = readFileSync(join(root, 'src/lib/server/scheduled_runs.ts'), 'utf8');
	const expected = /DIGEST_CRON = '([^']+)'/.exec(source)?.[1];
	if (expected && !crons.includes(expected)) fail(`built cron triggers ${JSON.stringify(crons)} do not include the digest cron "${expected}"`);
	for (const name of ['APP_ORIGIN', 'EMAIL_DELIVERY_ENABLED']) {
		if (!config.vars?.[name]) fail(`built wrangler config is missing var ${name} (set it in wrangler.toml [vars])`);
	}
	if (config.main !== 'index.js') fail(`built wrangler config main is ${JSON.stringify(config.main)}, expected "index.js"`);
}

if (failures.length > 0) {
	console.error('Worker build check FAILED:');
	for (const message of failures) console.error(`  - ${message}`);
	process.exit(1);
}
console.log('Worker build check passed: exports fetch + scheduled; cron trigger and required vars present.');
