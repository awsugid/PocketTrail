# Projects: build spec

For implementing agents. Decisions: [ADR 0013](adr/0013-projects-group-purposes-expected-amounts.md), [ADR 0014](adr/0014-per-organization-ticketing-credential.md), [ADR 0015](adr/0015-manage-purposes-split-manage-projects.md). Terms: [CONTEXT.md](../CONTEXT.md) (Project, Expected amount, Commitment fee, Check-out, Ticketing system). Conventions: [AGENTS.md](../AGENTS.md) (unit-named fields), [i18n.md](i18n.md), [mcp.md](mcp.md).

## Project

Fields: `name`, optional `startDate` / `endDate` (Asia/Jakarta `YYYY-MM-DD`), `notes`, and either an optional Pretix link (`pretixEventSlug`, `pretixCheckinListId`) or manual ticket figures (`feePerTicketMinor`, `ticketsSold`, `checkOuts`). No status field. Every change is written to the existing audit trail. A purpose has at most one project (`project_id`, nullable).

## Totals

Computed from allocations of the project's purposes only: `moneyInMinor` (income-kind purposes), `moneyOutMinor` (expense-kind purposes), `netMinor` = in minus out. Breakdown: one line per purpose with its kind and recorded amount. Expected amounts never enter these sums. All fields follow the unit naming rules (`…Minor`, `…At`, `…Date`).

## Ticketing

Org settings hold one Pretix connection: base URL, organizer slug, token (encrypted, write-only; see ADR 0014).

"Sync from Pretix" is a manual button on the project; there is no cron. Sync:

1. Creates, if missing, two purposes under the project (identified by `purposes.ticket_role` = `collected` / `refund`, so renaming them is safe): "Commitment fee · {project name}" (income) and "Refund commitment fee · {project name}" (expense).
2. Sets their expected amounts:
   - Collected = sum of `price` of paid order positions: `orderpositions/?order__status=p` (canceled excluded).
   - Refund owed = distinct order positions with a successful, non-automatic (`auto_checked_in=false`) check-in of type `exit` on the chosen check-in list: `checkins/?type=exit&successful=true&list=ID`, times each position's `price`.
3. Re-sync overwrites the expected amounts and records `syncedAt`, and stores the paid-ticket and check-out counts in `tickets_sold` / `check_outs` so the project page can show them. The UI picks the event and check-in list from the organizer's Pretix events (`GET /events/`), and the project list offers one-click "make project" for unlinked IDR events.

API: header `Authorization: Token <token>`; paginated `{count, next, results}`, 50 per page, follow `next`.

Manual entry: expected collected = fee x tickets sold; refund owed = fee x check-outs.

Expected vs recorded panel: for each of the two purposes show expected, recorded and the difference (all `…Minor`).

## On-site cash

Handled only by allocating the pre-event cash withdrawal to project purposes (refunds, on-site spend, "cash returned"). No cash pocket and no new code beyond normal allocation; document it in the UI help.

## Permissions

As in ADR 0015: `ManagePurposes` (create/rename/delete purposes, notes, responsible members), `ManageProjects` (requires `ManagePurposes`; role editor enforces both directions), `DocumentTransactions` unchanged for allocating and evidence. `ViewTransactions` sees projects read-only. The migration grants `ManagePurposes` to every role with `DocumentTransactions` and `ManageProjects` to every role with `ManageRoles`.

## MCP

New scopes: `projects:read`, `projects:write`, `purposes:write`. Define everything in `src/lib/server/mcp_contract.ts` and list in [mcp.md](mcp.md).

- Read: `list_projects`, `project_details` (totals, breakdown, expected vs recorded, all `…Minor`).
- Write: create/update project (including Pretix slug and list id, manual figures), set a purpose's project (move in and out), create purpose (needs `ManagePurposes` and `purposes:write`), run Pretix sync.
- Web-only: the Pretix token and "Create project from tag".
- Every MCP write needs `ManageProjects` (or `ManagePurposes` for create purpose) in that organization, on top of the scope.

## Integration

- The transaction page shows each allocation's project.
- The transactions list gets a Project filter: any allocation to a purpose of the project.
- Purposes list and detail show the project and, with `ManageProjects`, let you set it.

## Create project from tag

Web-only. Preview lists the purposes that tagged transactions are allocated to, plus any untagged money those purposes carry. Confirming creates a new project and moves those purposes into it (audited).

## UI copy

Bahasa Indonesia by default, casual tone, "Proyek" for Project. Follow [i18n.md](i18n.md): add keys to `messages/en.json` and run `node scripts/i18n-sync.mjs`.

## Implementation slices

Each slice is its own commit.

- S1: model (migration, `project_id`), permissions (ManagePurposes, ManageProjects, migration, role editor), project service.
- S2: project pages, transaction and purpose integration, create-from-tag.
- S3: Pretix connection, sync, expected vs recorded panel.
- S4: MCP scopes, tools and contract, `docs/mcp.md`.
- S5: full verification (`npm test`).
