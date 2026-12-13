#!/usr/bin/env node
// The one test command.
//
//   npm test                      everything, fast suites first, one summary at the end
//   npm run test:fast             type check + unit tests (no Worker, no browser)
//   npm test -- ui mentions       only the named suites (names or groups: fast, e2e)
//   npm test -- --skip ui         everything except the named suites
//   npm test -- --list            show suites and exit
//   npm test -- --bail            stop at the first failing suite
//   npm test -- --verbose         stream every suite's output instead of only failures
//
// Every suite's full output goes to test-results/logs/<suite>.log; a machine
// readable summary goes to test-results/summary.json. The exit code is non-zero
// if any suite failed.
//
// All e2e suites share ONE built Worker: this script copies the repo and runs
// `npm run build` once, then each suite resets the local D1 database and restarts
// `wrangler dev` against that build (see e2e/harness.mjs). Each e2e script is
// still runnable on its own (`node e2e/ui.mjs`); it just builds for itself then.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
process.chdir(repo);
const results_dir = join(repo, 'test-results');
const logs_dir = join(results_dir, 'logs');
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const SUMMARY_LINE = /^SUMMARY (\S+): (\d+) passed, (\d+) failed\s*$/;

const strip = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

// ------------------------------------------------------------------ suites
// `group`: fast = no Worker/browser; e2e = needs the shared built Worker.
const SUITES = [
	{
		name: 'check',
		group: 'fast',
		command: ['npm', 'run', 'check'],
		describe: 'svelte-kit sync + svelte-check (types)',
		parse(output, code) {
			const machine = output.match(/COMPLETED \d+ FILES (\d+) ERRORS (\d+) WARNINGS/);
			const human = output.match(/found (\d+) errors? and (\d+) warnings?/);
			const list = output.match(/- (\d+) errors?\n- (\d+) warnings?/);
			const m = machine ?? human ?? list;
			if (!m) return { detail: code === 0 ? 'ok' : 'no result line' };
			return { detail: `${m[1]} errors, ${m[2]} warnings`, failed: Number(m[1]) };
		}
	},
	{
		name: 'unit',
		group: 'fast',
		command: ['npm', 'run', 'test:unit'],
		describe: 'vitest: pure server rules, parser, money, permissions, MCP',
		parse(output) {
			const tests = output.match(/^\s*Tests\s+(?:(\d+) failed \| )?(?:(\d+) passed)?/m);
			const files = output.match(/^\s*Test Files\s+.*\((\d+)\)/m);
			if (!tests) return { detail: 'no result line' };
			const failed = Number(tests[1] ?? 0);
			const passed = Number(tests[2] ?? 0);
			return { passed, failed, detail: `${passed} passed, ${failed} failed (${files?.[1] ?? '?'} files)` };
		}
	},
	{
		name: 'extraction',
		group: 'fast',
		command: ['npm', 'run', 'test:extraction'],
		describe: 'browser statement-extraction helper (plain Node)',
		parse: (output, code) => ({ detail: code === 0 ? 'all assertions passed' : 'failed' })
	},
	{
		// Checks the SHARED e2e build (the repo copy that `npm run build` just produced), so it needs no
		// build of its own and can never look at a stale `.svelte-kit` in the working tree.
		name: 'check:build',
		group: 'e2e',
		optional: () => (pkg.scripts?.['check:build'] ? null : 'no `check:build` npm script in this checkout'),
		command: (workspace) => [process.execPath, join(workspace, 'scripts/check-worker-build.mjs')],
		describe: 'built Worker exports fetch + scheduled, carries the cron trigger and required vars',
		parse: (output, code) => ({ detail: code === 0 ? 'ok' : 'failed' })
	},
	{ name: 'runtime', group: 'e2e', command: ['node', 'e2e/run.mjs'], describe: 'HTTP security/authorization checks against the built Worker' },
	{ name: 'journeys', group: 'e2e', command: ['node', 'e2e/journeys/runner.mjs'], describe: 'user journeys: inventory, txns, imports, settings, races, responsibility, invitations, action access, claims, oauth' },
	{ name: 'ui', group: 'e2e', command: ['node', 'e2e/ui.mjs'], describe: 'rendered UI at several viewports (Playwright)' },
	{ name: 'redesign', group: 'e2e', command: ['node', 'e2e/redesign.mjs'], describe: 'whole-expense review flow and responsive screenshots (Playwright)' },
	{ name: 'mentions', group: 'e2e', command: ['node', 'e2e/mentions.mjs'], describe: 'discussion @-mention picker and notifications (Playwright)' },
	{ name: 'org-logo', group: 'e2e', command: ['node', 'e2e/org-logo.mjs'], describe: 'organization logo upload/replace/remove, public image route, shell and switcher (Playwright)' },
	{ name: 'claims', group: 'e2e', command: ['node', 'e2e/claims.mjs'], describe: 'reimbursement claims: claimant flow (submit, withdraw, revise, thread) and reviewers (pool, Lewati/Tolak/Minta revisi/Setujui, org queue, mark paid) at 390 and 1440 (Playwright)' },
	{ name: 'entry', group: 'e2e', command: ['node', 'e2e/entry.mjs'], describe: 'reimbursement entry points: claimant home and shell, reviewer badge, My work claims, member home unchanged (Playwright)' },
	{ name: 'email-history', group: 'e2e', command: ['node', 'e2e/email-history.mjs'], describe: 'email history list, preview and permissions (Playwright)' },
	{ name: 'projects', group: 'e2e', command: ['node', 'e2e/projects.mjs'], describe: 'projects: create, add purpose, totals, read-only member, transaction/purpose project filter, create from tag, role editor link (Playwright)' }
];

// -------------------------------------------------------------------- args
function parseArgs(argv) {
	const opts = { fast: false, list: false, verbose: Boolean(process.env.PT_TEST_VERBOSE), bail: false, only: [], skip: [] };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--fast') opts.fast = true;
		else if (arg === '--list') opts.list = true;
		else if (arg === '--verbose' || arg === '-v') opts.verbose = true;
		else if (arg === '--bail') opts.bail = true;
		else if (arg === '--only') opts.only.push(...(argv[++i] ?? '').split(',').filter(Boolean));
		else if (arg === '--skip') opts.skip.push(...(argv[++i] ?? '').split(',').filter(Boolean));
		else if (arg === '--help' || arg === '-h') {
			process.stdout.write(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
			process.exit(0);
		} else if (arg.startsWith('-')) {
			process.stderr.write(`unknown option ${arg} (try --help)\n`);
			process.exit(2);
		} else opts.only.push(...arg.split(',').filter(Boolean));
	}
	return opts;
}

const matches = (suite, name) => name === suite.name || name === suite.group || name === 'full';

function select(opts) {
	const known = new Set(['fast', 'e2e', 'full', ...SUITES.map((s) => s.name)]);
	for (const name of [...opts.only, ...opts.skip]) {
		if (!known.has(name)) {
			process.stderr.write(`unknown suite or group "${name}". Known: ${[...known].join(', ')}\n`);
			process.exit(2);
		}
	}
	let chosen = SUITES;
	if (opts.fast) chosen = chosen.filter((s) => s.group === 'fast');
	if (opts.only.length) chosen = chosen.filter((s) => opts.only.some((name) => matches(s, name)));
	if (opts.skip.length) chosen = chosen.filter((s) => !opts.skip.some((name) => matches(s, name)));
	return chosen;
}

// ----------------------------------------------------------------- running
const fmt = (ms) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}s`);

let activeChild = null;

function exec(command, { env, logPath, verbose, timeoutMs }) {
	return new Promise((resolve) => {
		const started = Date.now();
		let output = '';
		const child = spawn(command[0], command.slice(1), {
			cwd: repo,
			env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...env },
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: true
		});
		activeChild = child;
		const take = (chunk) => {
			const text = chunk.toString();
			output += text;
			if (verbose) process.stdout.write(text);
		};
		child.stdout.on('data', take);
		child.stderr.on('data', take);
		const timer = setTimeout(() => {
			output += `\n[test runner] timed out after ${fmt(timeoutMs)}; killing\n`;
			try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
		}, timeoutMs);
		const finish = (code, signal) => {
			clearTimeout(timer);
			activeChild = null;
			output = strip(output);
			writeFileSync(logPath, output);
			resolve({ code: code ?? (signal ? 1 : 0), output, ms: Date.now() - started });
		};
		child.on('error', (error) => { output += `\n${error.message}\n`; finish(1); });
		child.on('close', finish);
	});
}

function evaluate(suite, run) {
	const { code, output } = run;
	const lines = output.split('\n');
	const summaries = lines.map((line) => line.match(SUMMARY_LINE)).filter(Boolean).map((m) => ({ name: m[1], passed: Number(m[2]), failed: Number(m[3]) }));
	const own = summaries.find((s) => s.name === suite.name);
	const subs = summaries.filter((s) => s.name.startsWith(`${suite.name}/`));
	let status = code === 0 ? 'pass' : 'fail';
	let detail = '';
	let passed;
	let failed;
	if (suite.parse) {
		const parsed = suite.parse(output, code);
		({ passed, failed } = parsed);
		detail = parsed.detail;
		if (parsed.failed > 0) status = 'fail';
	} else if (own) {
		({ passed, failed } = own);
		detail = `${own.passed} passed, ${own.failed} failed`;
		if (own.failed > 0) status = 'fail';
	} else {
		status = 'fail';
		detail = 'no SUMMARY line (suite crashed before finishing)';
	}
	if (code !== 0 && status === 'fail' && !detail) detail = `exit code ${code}`;
	if (code !== 0 && own?.failed === 0) detail += ` (exit code ${code})`;
	return { status, detail, passed, failed, subs };
}

function failureExcerpt(output) {
	const lines = output.split('\n');
	const interesting = lines.filter((line) => /^\s+FAIL\s|^FAIL |\bERROR\b|Error:|AssertionError|✗|×|failed with|did not become ready|crashed|threw/.test(line));
	const picked = interesting.length ? interesting.slice(0, 25) : lines.filter(Boolean).slice(-25);
	return picked.map((line) => `    ${line.length > 220 ? `${line.slice(0, 220)}…` : line}`).join('\n');
}

// -------------------------------------------------------------------- main
const opts = parseArgs(process.argv.slice(2));
const chosen = select(opts);

if (opts.list) {
	for (const suite of SUITES) {
		const skipped = suite.optional?.();
		process.stdout.write(`${suite.name.padEnd(14)} ${suite.group.padEnd(5)} ${suite.describe}${skipped ? `  [skipped: ${skipped}]` : ''}\n`);
	}
	process.exit(0);
}
if (chosen.length === 0) {
	process.stderr.write('no suites selected\n');
	process.exit(2);
}

rmSync(results_dir, { recursive: true, force: true });
mkdirSync(logs_dir, { recursive: true });

const startedAt = Date.now();
const rows = [];
let workspace = '';

function cleanup() {
	if (workspace && !process.env.PT_KEEP_E2E_ROOT) rmSync(workspace, { recursive: true, force: true });
	workspace = '';
}
function stopEverything(code) {
	try { if (activeChild) process.kill(-activeChild.pid, 'SIGTERM'); } catch { /* gone */ }
	cleanup();
	process.exit(code);
}
process.on('SIGINT', () => stopEverything(130));
process.on('SIGTERM', () => stopEverything(143));

const note = (text) => process.stdout.write(`${text}\n`);
note(`PocketTrail tests — ${chosen.length} suite${chosen.length === 1 ? '' : 's'}: ${chosen.map((s) => s.name).join(', ')}\n`);

let bailed = false;
for (const suite of chosen) {
	const row = { name: suite.name };
	rows.push(row);
	const reason = suite.optional?.();
	if (reason) {
		Object.assign(row, { status: 'skip', detail: reason, ms: 0 });
		note(`– ${suite.name}: skipped (${reason})`);
		continue;
	}
	if (bailed) {
		Object.assign(row, { status: 'not-run', detail: 'stopped by --bail', ms: 0 });
		continue;
	}

	const env = {};
	if (suite.group === 'e2e') {
		if (!workspace) {
			// One workspace + one production build for every e2e suite.
			note('▶ e2e-build (copy repo + npm run build, shared by all e2e suites)');
			workspace = mkdtempSync(join(tmpdir(), 'pockettrail-e2e-'));
			const started = Date.now();
			const build = await exec(
				[process.execPath, '--input-type=module', '-e', `import { copyWorkspace, buildWorkspace } from ${JSON.stringify(join(repo, 'e2e/harness.mjs'))}; copyWorkspace(process.env.PT_E2E_ROOT); buildWorkspace();`],
				{ env: { PT_E2E_ROOT: workspace }, logPath: join(logs_dir, 'e2e-build.log'), verbose: opts.verbose, timeoutMs: 10 * 60_000 }
			);
			const buildRow = { name: 'e2e-build', ms: Date.now() - started, status: build.code === 0 ? 'pass' : 'fail', detail: build.code === 0 ? 'built once, reused by e2e suites' : 'build failed' };
			rows.splice(rows.length - 1, 0, buildRow);
			note(`  ${buildRow.status === 'pass' ? '✔' : '✘'} e2e-build — ${buildRow.detail} (${fmt(buildRow.ms)})`);
			if (build.code !== 0) {
				note(failureExcerpt(build.output));
				note(`    full log: test-results/logs/e2e-build.log`);
				row.status = 'not-run';
				row.detail = 'e2e build failed';
				row.ms = 0;
				bailed = true; // nothing e2e can run
				continue;
			}
		}
		Object.assign(env, { PT_E2E_ROOT: workspace, PT_E2E_PREBUILT: '1' });
		rmSync(join(workspace, '.wrangler/dev.log'), { force: true });
	}

	note(`▶ ${suite.name}`);
	const run = await exec(typeof suite.command === 'function' ? suite.command(workspace) : suite.command, { env, logPath: join(logs_dir, `${suite.name}.log`), verbose: opts.verbose, timeoutMs: 15 * 60_000 });
	if (suite.group === 'e2e' && existsSync(join(workspace, '.wrangler/dev.log'))) {
		cpSync(join(workspace, '.wrangler/dev.log'), join(logs_dir, `${suite.name}.worker.log`));
	}
	const result = evaluate(suite, run);
	Object.assign(row, result, { ms: run.ms });
	note(`  ${result.status === 'pass' ? '✔' : '✘'} ${suite.name} — ${result.detail} (${fmt(run.ms)})`);
	for (const sub of result.subs) note(`      ${sub.name.slice(suite.name.length + 1).padEnd(16)} ${sub.passed} passed${sub.failed ? `, ${sub.failed} failed` : ''}`);
	if (result.status === 'fail') {
		note(failureExcerpt(run.output));
		note(`    full log: test-results/logs/${suite.name}.log${suite.group === 'e2e' ? ` (worker log: ${suite.name}.worker.log)` : ''}`);
		if (opts.bail) bailed = true;
	}
}

// Keep the screenshots the UI suites wrote, then drop the shared workspace.
if (workspace) {
	for (const dir of ['ui', 'redesign', 'org-logo']) {
		const from = join(workspace, '.wrangler', dir);
		if (existsSync(from)) cpSync(from, join(results_dir, 'screenshots', dir), { recursive: true });
	}
	cleanup();
}

// ----------------------------------------------------------------- summary
const totalMs = Date.now() - startedAt;
const failed = rows.filter((r) => r.status === 'fail' || r.status === 'not-run');
const mark = { pass: 'PASS', fail: 'FAIL', skip: 'SKIP', 'not-run': 'NOT RUN' };
const width = Math.max(...rows.map((r) => r.name.length), 5);
const line = '─'.repeat(78);
note(`\n${line}\nTEST SUMMARY\n${line}`);
note(`${'suite'.padEnd(width)}  result   ${'details'.padEnd(52)} time`);
for (const row of rows) note(`${row.name.padEnd(width)}  ${mark[row.status].padEnd(7)}  ${(row.detail ?? '').slice(0, 52).padEnd(52)} ${fmt(row.ms)}`);
note(line);
const counted = rows.filter((r) => r.status !== 'skip');
const passedSuites = rows.filter((r) => r.status === 'pass').length;
const sum = (key) => rows.reduce((total, r) => total + (typeof r[key] === 'number' ? r[key] : 0), 0);
note(`${passedSuites}/${counted.length} suites passed${rows.some((r) => r.status === 'skip') ? `, ${rows.filter((r) => r.status === 'skip').length} skipped` : ''} · ${sum('passed')} checks/tests passed, ${sum('failed')} failed · ${fmt(totalMs)} total`);
note(failed.length === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failed.map((r) => r.name).join(', ')})`);

writeFileSync(join(results_dir, 'summary.json'), JSON.stringify({ ok: failed.length === 0, durationMs: totalMs, suites: rows }, null, 2));
process.exit(failed.length ? 1 : 0);
