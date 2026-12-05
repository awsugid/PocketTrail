# 0008: Money as integer minor units and unit-carrying field names

## Status

Accepted

## Context

Representing currency as floating-point rupiah in JavaScript/TypeScript risks rounding drift in ledger totals and allocation checks. Separately, unlabeled values in API and MCP payloads invite misinterpretation. Two real cases: an epoch timestamp field (`balanceAfter`) sat beside an unlabeled `balance` field and looked like a monetary figure, and review timestamps were epoch-millisecond numbers in fields named `…At` while `purpose_details` returned locale-formatted strings in the same-named fields.

## Decision

All stored and computed monetary values are exact integer minor units (`100` minor units = Rp `1`), bounded by `MAX_SAFE_MINOR` (`9_000_000_000_000_000`, inside `Number.MAX_SAFE_INTEGER`). Allocation totals are compared with `BigInt` arithmetic in `allocationExact()` (`src/lib/purposes.ts`).

Formatting and parsing use integer arithmetic only. Two modules currently carry these helpers (`fmtMoney`, `parseMinor`, `parseRupiah`, `rupiahInput`, `MAX_SAFE_MINOR`): `src/lib/money.ts` is the strict version that throws on an out-of-range value (`assertSafeMinor()`, covered by `tests/money.test.ts`) and is used by `src/lib/server/ledger.ts` and `src/lib/server/notification_mail.ts`; `src/lib/fmt.ts` keeps a parallel copy that most forms, imports and list filters still import (`src/lib/server/list_filters.ts`, `src/lib/server/txns/allocations.ts`, `src/lib/server/imports.ts`, and the Svelte pages) and also hosts `isoAt()`. Folding the `fmt.ts` copy into `money.ts` is open follow-up, not a decision against it.

Field names carry their units explicitly across SQL schemas, server payloads, and MCP contracts. The rules are the table in `AGENTS.md` → Conventions and are repeated in [docs/mcp.md](../mcp.md):

| Kind | Form | Name ends in |
| --- | --- | --- |
| Money | integer minor units | `_minor` (SQL) / `Minor` (TypeScript, JSON) |
| Instant | ISO-8601 UTC string (`2026-01-31T09:05:00.000Z`) | `At` |
| Calendar date | `YYYY-MM-DD` (Asia/Jakarta statement date) | `date` / `…Date` / `…On` |
| Duration | number | `Ms` / `Days` |
| Display string | formatted for people, web pages only | `Label` / `Text` |

- Money examples: `amountMinor`, `balanceMinor`, `closingBalanceMinor`, `incomeMinor`, `expenseMinor`, `netMinor` (`src/lib/server/ledger.ts`), `totalAllocatedMinor`, `unallocatedMinor` (`src/lib/server/list_data.ts`), and the echoed filter bounds `minMinor` / `maxMinor` (`src/lib/server/list_filters.ts`).
- Instants cross every boundary as ISO-8601 strings, never epoch numbers. Epoch milliseconds and snake_case stay inside D1 rows and the service that reads them, converted at the boundary with `isoAt()` (`src/lib/fmt.ts`). Examples: `review.requestedAt` and `review.decision.decidedAt` (`src/lib/server/expense_reviews.ts`); `pocket.balanceReportedAt`, the ISO instant of the latest transaction the balance was reported on and explicitly not a money value, replacing `balanceAsOf` (`src/lib/server/ledger.ts`); and every `purpose_details` timestamp (`createdAt`, `updatedAt`, `approvedAt`, `suppressedAt`, `evidence[]`, `messages[]`, `audit[]`), now ISO-8601 UTC rather than Jakarta-formatted text (`src/lib/server/purposes/detail.ts`).
- Calendar dates keep their own form: the echoed list `selection` uses `fromDate` / `toDate` (`src/lib/server/list_filters.ts`), while the `from` / `to` / `min` / `max` input query parameters keep their wire names, with `min`/`max` in rupiah.
- The MCP output shape is declared once in `src/lib/server/mcp_contract.ts`, built with the schema kit `src/lib/server/mcp_schema.ts` (`s.instant()`, `s.date()`, `s.int()`), and `tools/list` `outputSchema` is generated from it. `mcpOutput()` (`src/lib/server/mcp.ts`) drops formatted `…Label` strings, normalizes signed transaction amounts to non-negative `amountMinor` paired with `direction: 'in' | 'out'`, and masks account-like digit runs. Renames are listed in [docs/mcp.md](../mcp.md); change a tool's output by changing the service and the contract in the same commit.

## Consequences

- Ledger arithmetic, allocation equality, and balance checks stay exact end to end, verified by `tests/money.test.ts` and `tests/mcp_output.test.ts`.
- `tests/mcp_contract.test.ts` validates every tool's real result against its output schema for a multi-organization connection, a legacy single-organization grant and a static credential, so a field renamed in a service without the contract fails a test.
- Human-facing form inputs and ledger `min`/`max` filters accept rupiah and convert strictly at the boundary (`parseRupiah()` / `rupiahInput()`); tool descriptions call out rupiah inputs wherever they differ from `*Minor` fields (the `MONEY` constant in `mcp_contract.ts`).
- Components format server data directly: `fmtTs`, `fmtMoment` and `fmtTsOrDash` accept either epoch milliseconds or an ISO string (`src/lib/fmt.ts`).
- Review semantics behind `review.*` fields are in [expense-review-rules.md](../expense-review-rules.md); contributor-facing conventions are in [AGENTS.md](../../AGENTS.md).
