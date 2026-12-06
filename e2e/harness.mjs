// Shared runtime harness for the migration slice's checks.
//
// It does the real thing rather than approximating it: it applies the project's
// own migrations to a local D1 database, seeds the synthetic fixtures, builds
// the Worker with the Cloudflare adapter, runs it under `wrangler dev`, and
// serves it over HTTP on loopback. Nothing here touches a remote binding.

import { spawn, spawnSync } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { request as httpRequest } from 'node:http';

const SOURCE = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

// Workspace: by default each script gets its own throwaway copy of the repo and
// builds it. `npm test` instead builds ONE workspace (see scripts/test.mjs) and
// hands it to every e2e suite through PT_E2E_ROOT + PT_E2E_PREBUILT=1; each
// suite then only resets the local database and restarts the Worker.
const SHARED_ROOT = process.env.PT_E2E_ROOT || '';
export const ROOT = SHARED_ROOT || mkdtempSync(join(tmpdir(), 'pockettrail-e2e-'));
if (!SHARED_ROOT) copyWorkspace(ROOT);

/** Copies the repo (minus state and secrets) into `root` and links node_modules. */
export function copyWorkspace(root) {
	cpSync(SOURCE, root, { recursive: true, filter: (path) => !['node_modules', '.git', '.wrangler', '.svelte-kit', '.dev.vars', '.env', '.delta', '.playwright-mcp', 'test-results'].includes(basename(path)) && !basename(path).startsWith('.env.') && !basename(path).startsWith('.dev.vars.') });
	symlinkSync(join(SOURCE, 'node_modules'), join(root, 'node_modules'), 'dir');
}
export const PORT = Number(process.env.E2E_PORT ?? 5299);
export const ORIGIN = `http://127.0.0.1:${PORT}`;
/** Synthetic signing key written only inside the isolated test workspace. */
export const SECRET = 'e2e-session-key-with-at-least-32-chars';
export const OTHER_SECRET = 'a-different-session-key-of-32-characters';

export function run(command, args, options = {}) {
	const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });
	if (result.status !== 0) {
		process.stderr.write(result.stdout ?? '');
		process.stderr.write(result.stderr ?? '');
		throw new Error(`${command} ${args.join(' ')} failed with ${result.status}`);
	}
	return result.stdout ?? '';
}

/** Minimal cookie jar: one per simulated browser session. */
export class Client {
	#jar = new Map();

	cookieHeader() {
		return [...this.#jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
	}

	absorb(response) {
		for (const raw of response.headers.getSetCookie()) {
			const [pair] = raw.split(';');
			const index = pair.indexOf('=');
			if (index < 0) continue;
			const name = pair.slice(0, index).trim();
			const value = pair.slice(index + 1).trim();
			if (value === '' || /max-age=0/i.test(raw)) this.#jar.delete(name);
			else this.#jar.set(name, value);
		}
		return response;
	}

	async request(path, init = {}) {
		const headers = new Headers(init.headers ?? {});
		const jar = this.cookieHeader();
		// A cookie the caller passed explicitly (a hand-made session) goes first, so it
		// wins over the jar (first occurrence wins server-side) instead of being replaced
		// by cookies the app set on earlier responses, such as the remembered locale.
		const explicit = headers.get('cookie');
		if (explicit && jar) headers.set('cookie', `${explicit}; ${jar}`);
		else if (jar) headers.set('cookie', jar);
		const response = await fetch(`${ORIGIN}${path}`, { ...init, headers, redirect: 'manual' });
		return this.absorb(response);
	}

	async get(path) {
		return this.request(path);
	}

	/** Browser form posts always carry an Origin header, and accept HTML, which
	 * is what makes SvelteKit answer with a 303 redirect rather than its JSON
	 * action result. */
	async postForm(path, fields, extraHeaders = {}) {
		const body = new URLSearchParams(fields);
		return this.request(path, {
			method: 'POST',
			headers: {
				'content-type': 'application/x-www-form-urlencoded',
				accept: 'text/html',
				origin: ORIGIN,
				...extraHeaders
			},
			body
		});
	}
}

/** A request whose Host header is chosen explicitly, so the loopback gate is
 * exercised the way an attacker would try to bypass it. */
export function rawRequest(hostHeader, { method = 'GET', path = '/healthz', headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const allHeaders = { host: hostHeader, ...headers };
		if (body !== undefined) allHeaders['content-length'] = Buffer.byteLength(body);
		const request = httpRequest(
			{ host: '127.0.0.1', port: PORT, method, path, headers: allHeaders },
			(response) => {
				let text = '';
				response.setEncoding('utf8');
				response.on('data', (chunk) => (text += chunk));
				response.on('end', () =>
					resolve({ status: response.statusCode, headers: response.headers, body: text })
				);
			}
		);
		request.on('error', reject);
		if (body !== undefined) request.write(body);
		request.end();
	});
}

export function extractCsrf(html) {
	return html.match(/name="csrf_token"\s+value="([0-9a-f]{32})"/)?.[1] ?? null;
}

export function setCookies(response) {
	return response.headers.getSetCookie?.() ?? [];
}

async function waitForServer(logPath, timeoutMs = 90_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(`${ORIGIN}/healthz`);
			if (response.ok) return;
		} catch {
			// not up yet
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`wrangler dev did not become ready; see ${logPath}`);
}

/** Synthetic secrets and the one registered OAuth client, written only inside the workspace. */
function writeDevVars() {
	mkdirSync(`${ROOT}/.wrangler`, { recursive: true });
	writeFileSync(
		`${ROOT}/.dev.vars`,
		`LOCAL_DEV=true\nEMAIL_DELIVERY_ENABLED=false\nSECRET_SESSION_KEY=${SECRET}\nGOOGLE_CLIENT_ID=e2e-synthetic.apps.googleusercontent.com\nTURNSTILE_SITE_KEY=1x00000000000000000000AA\nTURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA\nMCP_OAUTH_CLIENTS='${JSON.stringify([{clientId:'fixture-ai',name:'Synthetic AI client',redirectUris:['https://client.example.test/callback','https://client.example.test/alternate'],scopes:['finance:read','income:write','tags:write']}])}'\n`
	);
}

/** Production-shaped build of the workspace. Slow, so `npm test` does it once. */
export function buildWorkspace() {
	writeDevVars();
	run('npm', ['run', 'build']);
}

const d1 = (...args) => run('npx', ['wrangler', 'd1', ...args, '--local']);
const executeFile = (file) => d1('execute', 'DB', '--file', file);

/**
 * Fresh local D1 with the project's migrations and synthetic fixtures, plus any
 * suite-specific `seeds` (paths relative to the workspace). The migrated and
 * seeded state is snapshotted once; later resets just copy the snapshot back.
 */
export function resetDatabase(seeds = []) {
	const state = `${ROOT}/.wrangler/state`;
	const pristine = `${ROOT}/.wrangler/state-pristine`;
	rmSync(state, { recursive: true, force: true });
	if (existsSync(pristine)) cpSync(pristine, state, { recursive: true });
	else {
		d1('migrations', 'apply', 'DB');
		executeFile('tests/fixtures/seed.sql');
		executeFile('e2e/fixtures/extra.sql');
		cpSync(state, pristine, { recursive: true });
	}
	for (const seed of seeds) executeFile(seed);
}

/** Prepares this script's workspace: build (unless prebuilt) and a fresh database. */
export function prepareWorker(seeds = []) {
	const prebuilt = process.env.PT_E2E_PREBUILT === '1';
	process.stdout.write(prebuilt ? 'Resetting local database…\n' : 'Preparing local database and build…\n');
	process.stdout.write(`Isolated test workspace: ${ROOT}\n`);
	writeDevVars();
	resetDatabase(seeds);
	if (!prebuilt) run('npm', ['run', 'build']);
	return `${ROOT}/.wrangler/dev.log`;
}

async function portIsFree() {
	try {
		await fetch(`${ORIGIN}/healthz`);
		return false;
	} catch {
		return true;
	}
}

/** Runs `fn` against a freshly prepared Worker, and always stops it. */
export async function withWorker(fn, { seeds = [] } = {}) {
	if (!(await portIsFree())) throw new Error(`port ${PORT} is already serving something; stop it or set E2E_PORT`);
	const logPath = prepareWorker(seeds);
	const logFd = openSync(logPath, 'a');
	const server = spawn(
		process.platform === 'win32' ? 'npx.cmd' : 'npx',
		['wrangler', 'dev', '--ip', '127.0.0.1', '--port', String(PORT)],
		{
			cwd: ROOT,
			detached: true,
			stdio: ['ignore', logFd, logFd],
			env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }
		}
	);
	try {
		await waitForServer(logPath);
		return await fn();
	} finally {
		try {
			process.kill(-server.pid, 'SIGTERM');
		} catch {
			// already gone
		}
		closeSync(logFd);
		// The next suite reuses this port, so wait until nothing answers on it.
		for (let i = 0; i < 50 && !(await portIsFree()); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
