# PocketTrail — agent notes

## Testing

Run `npm test` before you hand work back. It runs everything (type check,
unit tests, every e2e suite) fastest-first and ends with one summary table; a
non-zero exit means something failed. Details: README, "Checks".

- `npm run test:fast` — type check + unit tests only; use it in tight loops.
- `npm test -- ui mentions` — only the named suites (`--list` shows them).
- Failing suites print their failing lines and a log path under
  `test-results/logs/`.
- Do not invent a new test entry point: add e2e scripts to `SUITES` in
  `scripts/test.mjs` and report with `createSuite` from `e2e/report.mjs`.
- `npm run preview:approval` is an interactive preview server, not a test.
