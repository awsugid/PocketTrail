# 0013: Projects group purposes; expected amounts never count as money

## Status

Accepted. Build spec: [docs/projects.md](../projects.md). Terms: [CONTEXT.md](../../CONTEXT.md) (Project, Expected amount, Commitment fee).

## Context

Events and other community work (merchandise, a website rebuild) span many bank transactions and many purposes (lodging, food, transport, commitment fees). Organizers want one view of the money in, money out and net of a piece of work. Ticket sales and check-outs live in a ticketing system (Pretix), and organizers want to compare what it says should have been collected or refunded with what the bank shows.

## Decision

1. **A project groups purposes.** A purpose belongs to at most one project; a purpose without a project is general spending or income. A project's totals are the sums of its purposes' allocations, split into income and expense by purpose kind.
2. **Money reaches a project only through allocations.** There is no direct transaction-to-project link. A cost shared by several projects is divided by allocating the transaction across purposes of each project, never by putting one purpose in several projects.
3. **Expected amounts never count as money.** Figures from the ticketing system (fees collected, refunds owed) are stored as expected amounts on the matching purposes, shown beside the recorded amount with the difference, and excluded from every money in, money out and net total. The ledger stays bank-true.

## Alternatives considered

- **Link transactions to projects directly.** Duplicates what allocations already say, and lets a transaction's project disagree with its purposes. Rejected.
- **Both a transaction link and a purpose link.** Two sources of truth that can contradict each other. Rejected.
- **Write Pretix figures into totals.** Mixes unreconciled, third-party numbers into the ledger and hides discrepancies instead of exposing them. Rejected.

## Consequences

- Projects need only a `project_id` on purposes plus a project table; existing allocation, review and approval rules are untouched ([ADR 0001](0001-whole-expense-approval.md)).
- Moving a purpose between projects moves its allocations' contribution with it; every change is audited.
- On-site cash is handled by allocating the cash withdrawal to project purposes, with no cash pocket.
- Reconciliation is visible: expected versus recorded, per purpose, per project.

## Amendment — Project transaction pool & auto-allocation (migration 0034)

Organizers often fund an event through several pooled transfers or cash withdrawals (e.g. advances to committee leads) that cover many receipts (food, venue, refunds, swag), making manual per-transaction slicing tedious.

- **Manual expected amounts on any purpose:** Organizers can enter an optional expected amount (`expected_minor`, `expected_source = 'manual'`) when creating or editing any project purpose, alongside Pretix-synced ticket amounts.
- **Project transaction pool (`project_transactions`):** Organizers with `ManageProjects` + `DocumentTransactions` can link unallocated bank transactions (full remaining amount or a partial slice) into a project pool without immediately splitting each transaction per purpose.
- **Reconciliation & auto-allocation:** The project page compares `Sum(unallocated pool transactions)` against `Sum(remaining expected purposes)` per direction (income / expense). When balanced (or for unambiguous 1:1 exact-amount matches), **Auto-allocate** previews and commits standard `allocations` rows inside a CAS-guarded batch (exact 1:1 matches first, then deterministic distribution for pooled transfers).
- **Invariants preserved:** Whole-expense approval ([ADR 0001](0001-whole-expense-approval.md)), separation of duties ([ADR 0002](0002-separation-of-duties.md)), and organization bank ledger balances remain strictly bank-true and unchanged.

## Amendment 2 — Project headline totals include unallocated purpose amounts

Organizers create projects and enter or sync purpose amounts (Pretix commitment fees, refunds, venue/catering costs) before bank payouts or reimbursements arrive. Showing `Rp 0` for `Money in`, `Money out`, and `Net` until transactions are linked hides the project's actual financial picture.

- **Project totals calculation:** On project list and detail views, each purpose contributes its recorded bank allocations when present (`recordedMinor > 0`), and falls back to its expected amount (`expectedMinor ?? 0`) when no bank transaction is allocated yet.
- **Bank transparency preserved:** `ProjectDetail` also exposes `recordedMoneyInMinor`, `recordedMoneyOutMinor`, and `recordedNetMinor` (sum of committed `allocations` only), shown as a subtle subtitle (`Bank recorded: …`) beneath any stat card that includes unallocated expected amounts. Organization-wide ledger totals and pocket balances are untouched and remain strictly bank-true.
