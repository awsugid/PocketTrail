# PocketTrail — agent notes

## Read first

- [`CONTEXT.md`](CONTEXT.md) — domain glossary; use these terms in code, UI copy and tests.
- [`docs/adr/README.md`](docs/adr/README.md) — durable decisions (whole-expense approval, separation of
  duties, MCP scoping, config and migrations, money and unit names); add or amend an ADR when you change one.
- [`docs/expense-review-rules.md`](docs/expense-review-rules.md) and [`docs/mcp.md`](docs/mcp.md) — the review
  rules map and the MCP interface.
- [`docs/i18n.md`](docs/i18n.md) — UI strings are Bahasa Indonesia by default with per-user English
  (Paraglide): never hard-code user-facing text in converted areas; add a key to `messages/en.json` and
  run `node scripts/i18n-sync.mjs`. MCP output, code and `CONTEXT.md` stay English.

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
- `npm run preview:emails` renders every email (id + en) to `test-results/email-previews/` with 390px
  screenshots in light, simulated Gmail dark and `prefers-color-scheme` dark; open its `index.html`.

## Conventions

**Units live in names.** Any value that crosses a boundary (MCP tool results, page `load`
data used by components, email/digest payloads) is named for what it is:

| Kind | Form | Name ends in | Example |
| --- | --- | --- | --- |
| Money | integer **minor units** (100 minor = Rp 1) | `Minor` | `amountMinor`, `closingBalanceMinor` |
| Instant | ISO-8601 UTC string (`2026-01-31T09:05:00.000Z`) | `At` | `requestedAt`, `createdAt` |
| Calendar date | `YYYY-MM-DD` (Asia/Jakarta statement dates) | `Date` / `On` (or bare `date`) | `fromDate`, `date` |
| Duration | number | `Ms` / `Days` | `graceMs`, `waitingDays` |
| Display string | already formatted for people | `Label` / `Text` | `amountLabel`, `createdAtLabel` |

- No bare `amount`, `balance`, `total`, `income`, `expense`, `net`; no epoch-millisecond numbers in an
  `…At` field. Epoch ms and snake_case (`created_at`, `amount_minor`) stay inside D1 rows and the
  service that reads them; convert at the boundary (`isoAt()` in `src/lib/fmt.ts`). `fmtTs`,
  `fmtMoment` and `fmtTsOrDash` accept either epoch ms or an ISO string, so components format
  server data directly.
- Formatted money/date strings (`…Label`) are for web pages only; MCP strips them.

**MCP contract.** Every tool's name, scope, input and output shape lives in
`src/lib/server/mcp_contract.ts` (schemas built with `src/lib/server/mcp_schema.ts`). `tools/list`
and its `outputSchema` are generated from it and `tests/mcp_contract.test.ts` validates each
tool's real result against it (multi-organization, legacy single-organization and static
credentials). Change a tool's output by changing the service **and** the contract in the same
commit; list renames in `docs/mcp.md`.
