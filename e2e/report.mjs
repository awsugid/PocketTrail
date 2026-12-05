// One reporting convention for every e2e suite, so `npm test` (scripts/test.mjs)
// and humans read the same thing. Each suite prints `  ok   <name>` and
// `  FAIL <name> — <detail>` lines, then ends with exactly one line:
//
//   SUMMARY <suite>: <passed> passed, <failed> failed
//
// and exits non-zero when anything failed.

export const SUMMARY_PATTERN = /^SUMMARY (\S+): (\d+) passed, (\d+) failed\s*$/;

export function printSummary(name, passed, failed) {
	process.stdout.write(`\nSUMMARY ${name}: ${passed} passed, ${failed} failed\n`);
	if (failed > 0) process.exitCode = 1;
}

/**
 * A check counter for a suite. `check` records one pass/fail line; `done`
 * prints the summary. `run` wraps a body so a thrown error (for example a
 * failed `assert`) is reported as one failed check instead of a bare stack.
 */
export function createSuite(name) {
	let passed = 0;
	let failed = 0;
	const suite = {
		name,
		get passed() {
			return passed;
		},
		get failed() {
			return failed;
		},
		check(label, condition, detail = '') {
			if (condition) {
				passed += 1;
				process.stdout.write(`  ok   ${label}\n`);
			} else {
				failed += 1;
				process.stdout.write(`  FAIL ${label}${detail ? ` — ${detail}` : ''}\n`);
			}
			return Boolean(condition);
		},
		/** For assert-style scripts: runs `fn`, counting it as one check named `label`. */
		async step(label, fn) {
			try {
				await fn();
				return suite.check(label, true);
			} catch (error) {
				return suite.check(label, false, error instanceof Error ? error.message.split('\n')[0] : String(error));
			}
		},
		done() {
			printSummary(name, passed, failed);
			return failed;
		},
		/** Runs `body(suite)`; an uncaught error becomes a failed check, then the summary prints. */
		async run(body) {
			try {
				await body(suite);
			} catch (error) {
				suite.check('suite ran to completion', false, error instanceof Error ? (error.stack ?? error.message) : String(error));
			}
			return suite.done();
		}
	};
	return suite;
}
