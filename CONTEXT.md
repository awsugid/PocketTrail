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
[ADR 0010](docs/adr/0010-organization-logo.md).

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
Permissions never cross organization boundaries; the claim pool is the one
shared surface, and acting on a claim there moves it into one organization.
_Avoid_: Global role, when describing access granted within one organization.

**Claimant**:
Anyone signed in to PocketTrail (no membership needed) who submits reimbursement
claims. A claimant sees only their own claims, their status and each claim's
thread, never any ledger. Their **payout details** (bank, account number,
account holder) live on their profile and prefill every claim.
_UI_: "Reimburse kamu"; "dari Budi".
_Avoid_: Member, which implies a role in an organization.

**Reimbursement claim**:
A claimant's request to be paid back for one receipt they paid with their own
money: exactly one receipt, one amount, a purchase date, a description and an
optional note on what it was for. It is submitted to no organization: it waits in
the claim pool until an organization takes it on. Once an organization approves
it, the claim belongs to that organization and automatically becomes a purpose
there, with the approver as its responsible member and the payout details
snapshotted. The money paid back is an ordinary expense (the **payout**)
allocated to that purpose; one payout can cover several claims. A payout
allocated wholly to approved claims with matching amounts (plus at most a small
**transfer fee**) is approved through those claims; see
[ADR 0001](docs/adr/0001-whole-expense-approval.md). A claimant can never approve
their own claim.
_UI_: "Reimburse"; "Ajukan reimburse"; the note is "Buat acara apa?".
_Avoid_: Expense, which is the bank movement; Reimbursement tag, which records nothing before payment.

**Claim status**:
Where a reimbursement claim stands, one of: **waiting** (in the pool, or back in
its organization's queue after a resubmission), **changes requested** (the
claimant must revise and resubmit), **approved**, **paid** (transfer proof is
attached), **declined** (closed with a reason), **expired** (nobody picked it up
within 30 days, or the claimant did not answer a change request within 30 days)
or **withdrawn** (the claimant took it back while it was waiting or changes were
requested; after approval only the organization can close it).
_UI_: Menunggu · Perlu revisi · Disetujui · Sudah dibayar · Ditolak · Hangus · Dibatalkan.

**Claim pool**:
Where reimbursement claims belonging to no organization wait, visible to anyone
who can approve transactions in at least one organization. This is the only
surface that crosses organization boundaries. It shows the claimant's name,
Google avatar, email domain only (such as @gmail.com) and number of previously
approved claims, plus the amount, date, description, note and receipt; never the
full email or payout details. A reviewer may **ignore** a claim (hides it only
for them), **decline** it (closes it for everyone, with a reason), **approve**
it, or **request changes**. Approving or requesting changes moves the claim into
the reviewer's chosen organization and out of the pool for good; from then on
that organization's members also see the claimant's email.
_UI_: "Reimburse masuk"; Setujui · Minta revisi · Tolak · Lewati.

**Possible duplicate**:
A warning on a reimbursement claim whose receipt image matches another claim's,
or whose claimant, amount and purchase date match another claim's. It never
blocks submission or approval.
_UI_: "Mungkin dobel".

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

**Notification preference**:
A user's own opt-out from one category of email, such as new claims in the claim
pool, weekly digests, mentions, or decisions on their claims. Every category is
on until the user turns it off on their Profile page, and the choice applies
across all their organizations.
_Avoid_: Transaction notification suppression, which an authorized member applies
to one transaction for everyone.

**Digest**:
A weekly per-organization summary email sent to members who still owe
documentation on open transactions: counts per reason (changes requested, needs
evidence, needs notes, needs details) with their total value, then the most
urgent items (counterparty, amount, statement date, reason), each linking to
the transaction, and one link to the member's work list.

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
A participant payment made to buy an event ticket; each event has one fee amount.
The collected fees are withdrawn from the pocket as cash before the event starts,
and a participant who checks out is refunded from that cash on site; the fee of
anyone who never checks out (a no-show, or someone who leaves without checking
out) is kept by the community. Cash spent on site and cash deposited back are
accounted for by allocating that withdrawal to the project's purposes, never as a
separate cash pocket.

**Check-out**:
A participant's recorded exit from an event in the ticketing system; it, not
check-in, makes their commitment fee refundable. An automatic check-out made by
the ticketing system at closing time does not count.

**Ticketing system**:
The tool that sells event tickets and records check-outs; an organization
connects at most one, currently Pretix, and a project not sold there has its
ticket figures entered by hand.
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
purposes hold documentation, never approval decisions. A purpose belongs to at
most one project; one without a project is general spending or income.

**Project**:
A piece of community work whose money is accounted for as a whole, such as an
event, a merchandise run or a website rebuild; dates are optional. Its purposes
are its breakdown lines (lodging, food, transport) and their allocations are its
totals. A cost shared by several projects is divided by allocation, never by
putting one purpose in several projects.
_UI_: "Proyek".
_Avoid_: Event (an event is one kind of project), tag (a tag labels transactions
but carries no amounts).

**Expected amount**:
What a purpose should total according to the ticketing system (commitment fees
collected, or refunds owed to participants who checked out), shown beside the
recorded amount its allocations actually total. It never counts as money in or
out; only allocations of bank transactions do.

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
