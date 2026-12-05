# 0008: Money as integer minor units and unit-carrying field names

## Status

Accepted

## Context

Representing currency as floating-point rupiah in JavaScript/TypeScript risks rounding drift in ledger totals and allocation checks. Separately, unlabeled integer fields in API and MCP payloads invite misinterpretation—most visibly when an epoch timestamp field (`balanceAfter`) sat beside an unlabeled `balance` field and looked like a monetary figure.

## Decision

All stored and computed monetary values are exact integer minor units (`100` minor units = Rp `1`), bounded by `MAX_SAFE_MINOR` (`9_000_000_000_000_000`) and parsed or formatted with integer arithmetic only in `src/lib/money.ts`.

Field names carry their units explicitly across SQL schemas, server payloads, and MCP contracts:

- Monetary integer fields end in `_minor` (SQL) or `Minor` (TypeScript/JSON), e.g., `amountMinor`, `balanceMinor`, `closingBalanceMinor`, `incomeMinor`, `expenseMinor`, `netMinor`, `totalAllocatedMinor`, and `unallocatedMinor` (`src/lib/server/ledger.ts`, `src/lib/server/list_data.ts`, `src/lib/server/mcp.ts`).
- Public/summary timestamps use explicit temporal names (`…At`, `…AsOf`) and ISO-8601 strings rather than bare epoch integers in ambiguous fields (e.g., `pocket.balanceAsOf` in `src/lib/server/ledger.ts`).
- In MCP output (`mcpOutput()` in `src/lib/server/mcp.ts`), redundant formatted currency strings are dropped when a `*Minor` field is present, and signed transaction amounts are normalized to non-negative `amountMinor` paired with `direction: 'in' | 'out'`.

## Consequences

- Ledger arithmetic, allocation equality (`allocationExact()`), and balance checks stay exact end-to-end, verified by `tests/money.test.ts` and `tests/mcp_output.test.ts`.
- Human-facing form inputs and ledger `min`/`max` query filters accept rupiah and convert strictly at the boundary (`parseRupiah()` / `rupiahInput()` in `src/lib/money.ts`); tool descriptions explicitly call out rupiah inputs whenever they differ from `*Minor` fields.
