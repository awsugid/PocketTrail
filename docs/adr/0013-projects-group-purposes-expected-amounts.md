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
