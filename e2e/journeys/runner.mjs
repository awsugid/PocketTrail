// Journey runner: boots the real Worker once, then runs each requested
// journey module against it. A journey module exports
//   export async function checks(ctx) { ... return failureCount; }
// where ctx carries the same harness primitives run.mjs uses. Usage:
//   node e2e/journeys/runner.mjs [module…]      (no modules = the default list)
//
// Journeys share one database, so order matters: a journey may change fixture
// state that later ones inherit. `oauth` rewrites Alice's role permissions and
// therefore runs last.
import {
	Client,
	ORIGIN,
	OTHER_SECRET,
	SECRET,
	extractCsrf,
	rawRequest,
	setCookies,
	withWorker
} from '../harness.mjs';
import { printSummary } from '../report.mjs';

export const DEFAULT_JOURNEYS = [
	'inventory',
	'txns',
	'imports',
	'settings',
	'races',
	'responsibility',
	'invitations',
	'claims',
	'action_access',
	'oauth'
];

const names = process.argv.slice(2);
const selected = names.length > 0 ? names : DEFAULT_JOURNEYS;

const ctx = {
	Client,
	ORIGIN,
	OTHER_SECRET,
	SECRET,
	extractCsrf,
	rawRequest,
	setCookies
};

/** Journey modules print `  ok …` / `  FAIL …` lines; count them as they go by. */
function countOutputLines() {
	const counts = { passed: 0, failed: 0 };
	const write = process.stdout.write.bind(process.stdout);
	let pending = '';
	process.stdout.write = (chunk, ...rest) => {
		pending += String(chunk);
		const lines = pending.split('\n');
		pending = lines.pop() ?? '';
		for (const line of lines) {
			if (/^\s+ok\s/.test(line)) counts.passed += 1;
			else if (/^\s+FAIL\s/.test(line)) counts.failed += 1;
		}
		return write(chunk, ...rest);
	};
	return { counts, stop: () => (process.stdout.write = write) };
}

let passed = 0;
let failed = 0;
const perJourney = [];
try {
	await withWorker(async () => {
		for (const name of selected) {
			const module = await import(`./${name}.mjs`);
			process.stdout.write(`\n— journey: ${name} —\n`);
			const counter = countOutputLines();
			let returned = 0;
			let crash = '';
			try {
				returned = await module.checks(ctx);
			} catch (error) {
				crash = error instanceof Error ? (error.stack ?? error.message) : String(error);
			} finally {
				counter.stop();
			}
			// Trust the module's own failure count if it saw more than the lines did.
			const journeyFailed = Math.max(counter.counts.failed, Number(returned) || 0) + (crash ? 1 : 0);
			if (crash) process.stdout.write(`  FAIL journey ${name} threw — ${crash}\n`);
			passed += counter.counts.passed;
			failed += journeyFailed;
			perJourney.push([name, counter.counts.passed, journeyFailed]);
		}
	});
} catch (error) {
	failed += 1;
	process.stdout.write(`  FAIL journey runner crashed — ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
}

process.stdout.write('\n');
for (const [name, ok, bad] of perJourney) process.stdout.write(`SUMMARY journeys/${name}: ${ok} passed, ${bad} failed\n`);
printSummary('journeys', passed, failed);
