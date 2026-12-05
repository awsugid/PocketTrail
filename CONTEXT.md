# PocketTrail

PocketTrail records community finances and assets for AWS User Group organizers.

## Language

**Organization**:
A community unit whose financial records and features are separated from other
organizations in PocketTrail.

**Organization logo**:
An optional image (PNG, JPG, WEBP or SVG, up to 1 MB) that identifies an
organization in the app shell, organization switcher, invitations, emails and MCP
`list_organizations`; without one, an initials monogram stands in. Its file is public
to anyone with the link. Changed by members who can manage roles; see
[ADR 0009](docs/adr/0009-organization-logo.md).

**Membership**:
A user's participation in a particular organization, with a role assigned within
that organization; one user can hold memberships in multiple organizations. A
membership is **joined** (active, holding its role's access), **invited**
(assignable and remindable, with no access until accepted), or **removed**
(retained for historical attribution, granting no access).

**Invited member**:
A person invited to an organization who has not accepted yet. They hold a
membership with a role but no access; they can be mapped, made responsible, and
reminded by email. Accepting with a matching verified Google sign-in turns the
same membership into a joined one, keeping every assignment. An invitation's
expiry does not remove an invited member.
_Avoid_: Pending user or guest, which suggest an account or partial access.

**Role / Permission**:
A **role** is a configurable, per-organization bundle of named **permissions**
(such as viewing, documenting, or approving transactions) assigned to a member.
Permissions never cross organization boundaries.
_Avoid_: Global role, when describing access granted within one organization.

**Pocket**:
A bank pocket holding community funds tracked for an organization. Its
current balance is reported as `balanceMinor` together with `balanceReportedAt`,
the ISO instant of the latest transaction the balance was reported on (not a
money value).
_Avoid_: Organization, when referring to the bank-held funds rather than the
community unit.

**Transaction (income / expense)**:
A bank transaction recording a movement of money in a pocket; one movement can
cover more than one purpose. **Income** (money coming in, zero or positive)
needs only an explanation and never requires approval; an **expense** (money
going out, negative) requires documentation and whole-expense review.
_Avoid_: Invoice or purpose, when referring to the movement of money itself.

**Jago transaction ID**:
A bank-provided reference extracted from a Jago statement and retained alongside
the corresponding transaction details in PocketTrail.

**Actor**:
A person associated with a transaction through a user-configured mapping from
the statement's source/destination. An actor is not necessarily a login user.
_Avoid_: User, when the person has not been established as an application member.

**Responsible member**:
The organization member (including an invited member) assigned to supply a
transaction's explanation and supporting evidence. A mapping can assign this
member automatically without requiring the bank counterparty to have an
application account.
_Avoid_: Actor, when referring specifically to the person accountable for details.

**Expense review**:
The single review round for one whole expense: submitting documentation opens a
**request** tied to the transaction's **revision**, and any one **eligible
reviewer** commits the **decision** (approved or changes requested), while
**excluded reviewers** (anyone currently or previously responsible for the
expense or any purpose it was allocated to) cannot decide. Material edits
invalidate the active round and reopen review; see
[expense-review-rules.md](docs/expense-review-rules.md).

**Reviewer**:
An organization member permitted to approve or request changes to a whole expense
(one bank transaction, one review, one decision). Anyone who is or ever was
responsible for the expense, directly or through any purpose it was allocated to,
is excluded; with no eligible reviewer the expense is blocked, never waived.
Income needs no review. Purposes carry documentation, not decisions.

**Needs your action**:
From the viewing member's perspective, a transaction waiting on them:
as responsible member when details are needed or changes were requested, or as
an eligible reviewer when it is pending review.

**Waiting**:
From the viewing member's perspective, a transaction pending review by someone
else (including when no eligible reviewer is currently available); no action is
required from the viewer.

**Digest**:
A weekly per-organization summary email sent to members who still owe
documentation on open transactions, containing links to those items.

**MCP connection / grant**:
An OAuth delegation letting an AI client act on a user's behalf within granted
scopes and the user's live per-organization permissions. New grants are
**user-wide** (covering every joined organization, evaluated per request), while
**legacy org-bound** grants remain restricted to the single organization they
were created in until reconnected. See [ADR 0004](docs/adr/0004-user-wide-mcp-live-per-org-isolation.md),
[ADR 0005](docs/adr/0005-legacy-org-bound-mcp-grants.md) and [docs/mcp.md](docs/mcp.md).

**MCP contract**:
The single definition of every MCP tool's name, scope, input and output shape,
in `src/lib/server/mcp_contract.ts` (built with `src/lib/server/mcp_schema.ts`).
`tools/list` and its `outputSchema` are generated from it, and
`tests/mcp_contract.test.ts` validates real tool results against it. Output
renames are listed in [docs/mcp.md](docs/mcp.md).

**Scheduled run**:
One cron invocation of the daily digest job, recorded in `scheduled_runs` as
`ok`, `skipped` (with the reason, such as a configuration problem) or `error`,
so a silent no-op is visible in Settings. Configuration (`APP_ORIGIN`,
`EMAIL_DELIVERY_ENABLED`, secrets) is validated by `src/lib/server/env.ts`. See
[ADR 0007](docs/adr/0007-config-secrets-and-additive-migrations.md).

**Money minor units**:
Exact integer currency amounts where 100 minor units equal Rp 1, used in storage
and APIs to avoid floating-point rounding. Fields that carry them end in
`Minor` (`_minor` in SQL), e.g. `amountMinor`, `balanceMinor`; human-facing
forms take rupiah and convert at the boundary. See
[ADR 0008](docs/adr/0008-money-minor-units-and-unit-named-fields.md).

**Unit-named fields**:
The naming rule for any value crossing a boundary: money ends in `Minor`,
instants are ISO-8601 UTC strings ending in `At` (`review.requestedAt`,
`decision.decidedAt`, `pocket.balanceReportedAt`, every `purpose_details`
timestamp), calendar dates are `YYYY-MM-DD` ending in `Date`/`On` or named
`date` (`selection.fromDate`, `selection.toDate`), and display strings end in
`Label`/`Text` and never reach MCP. Epoch milliseconds stay inside D1 rows. See
[AGENTS.md](AGENTS.md) conventions.

**Transaction notification suppression**:
An authorized decision to stop all notifications and summaries concerning a
transaction, including mention notifications. It does not supply missing evidence
or constitute approval.
_Avoid_: Reminder-only suppression, completion, or approval.

**Pocket owner**:
An active organization member responsible for a pocket's unmapped expenses,
its internal pocket movements, and income explanations when no active
income-responsibility role members exist. An invited member cannot own a pocket.
_Avoid_: Bank account owner or organization owner; neither defines this responsibility.

**Actor mapping**:
A pocket-specific association between a statement source/destination label and
an expense's responsible member. Multiple labels can identify the same member.
Saving a mapping also moves that pocket's matching expenses that still need
details and were never reassigned by hand.

**Internal pocket movement**:
Money moved between the organization's own pockets ("Pocket Money Out",
"Movement between Pockets"). Its responsible member is always the pocket owner;
actor mappings never apply to it.
_Avoid_: Bank account identity, which a label mapping does not establish.

**Income-responsibility role**:
The organization role whose active members share responsibility for explaining
income; any one of those members can supply the explanation.

**Income explanation**:
Member-authored notes identifying incoming funds' sender or source, including an
explanation when unknown. Supporting documents are optional; approval is not required.

**Commitment fee**:
A participant payment associated with an event ticket; its refund eligibility
is governed by the event's policy, which has not yet been established here.
_Avoid_: Processing fee, which is a payment gateway charge.

**Processing fee**:
A payment gateway charge that affects the net funds received from participant
payments.
_Avoid_: Commitment fee.

**Organizer**:
A community team member within the intended internal audience for PocketTrail.
This term does not by itself grant a particular permission level.

**Financial ledger**:
The community's record of income and expenses, currently maintained in Google
Sheets and intended to move into PocketTrail.
_Avoid_: Balance sheet, when referring to the income-and-expense record rather
than a formal statement of assets, liabilities, and equity.

**Allocation**:
The portion of a bank transaction's amount assigned to one purpose; a bank
transaction may be split across several purposes.

**Purpose**:
A named income or expense reason that one or more allocations are assigned to;
purposes hold documentation, never approval decisions.

**Evidence (supporting document)**:
A document attached to a transaction or purpose to explain or substantiate it,
such as an invoice or receipt, or an explicit reason why evidence is
unavailable.
_Avoid_: Invoice, when referring generically to all supporting evidence.

**Merchandise**:
Community-owned event goods, such as shirts and tumblers, whose remaining
quantities and current locations need to be tracked.
_Avoid_: Fixed asset, when referring to event merchandise stock.

**Stock location**:
A storage place or organizer holding merchandise, against which a current
quantity is recorded.

## Reference

- [Expense review rules](docs/expense-review-rules.md) — authoritative map of review rules in TypeScript and SQL.
- [Architecture Decision Records](docs/adr/README.md) — durable product and technical decisions.
- [MCP interface](docs/mcp.md) — tool contract, naming rules and output-field renames.
- [AGENTS.md](AGENTS.md) — contributor conventions (testing, units in names, MCP contract).
- [Deployment](docs/deployment.md) — configuration, secrets, migrations and the deploy command.
