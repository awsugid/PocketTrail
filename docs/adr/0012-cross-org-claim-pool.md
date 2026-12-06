# 0012: Reimbursement claims wait in one cross-organization pool

## Status

Accepted (2026-12-06). Implementation plan: [docs/plans/reimbursement-claims.md](../plans/reimbursement-claims.md).

## Context

Volunteers who pay for community things out of pocket (snacks, printing, a venue deposit) need a way to ask
to be paid back. Today that happens in chat, and the payout reaches PocketTrail only as an unexplained bank
expense weeks later. Many of these people are not, and should not become, members of an organization: they
have no business seeing a ledger, and organizers do not want to invite every helper first. A helper also
often does not know which AWS User Group organization will pay; organizers decide that among themselves.

Every other surface in PocketTrail is scoped to one organization: permissions never cross organization
boundaries ([ADR 0004](0004-user-wide-mcp-live-per-org-isolation.md)), and pre-auth pages never name an
organization ([ADR 0009](0009-pre-auth-privacy-and-return-paths.md)).

## Decision

1. **Anyone signed in can claim.** A **claimant** is any user with a verified Google sign-in; no membership
   is needed. One reimbursement claim is one receipt (PDF, PNG, JPEG or WEBP, at most 5 MB) plus amount (minor units),
   purchase date, description and an optional "what was it for" note. Payout details (bank, account number,
   holder) live on the claimant's profile and prefill each claim.
2. **Claims belong to no organization until one takes them.** A new claim waits in a single shared **claim
   pool**. The pool is visible to every user who holds `ApproveTransactions` (through an active, joined
   membership whose role does not grant `ExplainOwnActions`) in at least one organization. This is the only
   cross-organization surface; it is an explicit exception to "permissions never cross organization
   boundaries", limited to reading pooled claims and taking them.
3. **The pool hides contact and payout data.** Pool reviewers see the claimant's display name, Google
   avatar, email domain only (`@gmail.com`) and count of previously approved claims, so two people with the
   same name can be told apart, plus amount, purchase date, description, note, receipt and a "possible
   duplicate" warning. They never see the full email or payout details. Once an organization owns the claim
   (after Approve or Request changes), its members see the claimant's email; payout details are visible only
   to that organization, as a snapshot taken at approval.
4. **Acting on a pooled claim moves it into one organization, permanently.** Approve or Request changes
   requires choosing one of the reviewer's own organizations where they hold `ApproveTransactions`; the
   claim then leaves the pool, only that organization sees it, and resubmissions return to that
   organization's queue. The move is a compare-and-swap on "still pooled", so the first reviewer wins.
   Decline (with a reason) closes the claim for everyone. Ignore hides it only for that reviewer. A claimant
   can never act on their own claim. A claim nobody picks up within 30 days expires, and so does a claim whose
   change request goes unanswered for 30 days (the claimant is reminded on day 23).
5. **Approval creates the purpose.** Approving creates an expense purpose in the chosen organization with
   the receipt as evidence and the approver as responsible member; the payout expense is then allocated to
   it like any other allocation. How that payout's review is satisfied is recorded in the
   [ADR 0001 amendment](0001-whole-expense-approval.md#amendment-2026-12-06-approved-reimbursement-claims).
6. **The claimant sees the owning organization's name once it owns the claim.** Like the invitation
   exception in ADR 0009, being the claimant is proof of a relationship; before approval or a change request
   no organization is named to them.
7. **Spam controls sit on the claim form, not on sign-in.** Cloudflare Turnstile is verified server-side on
   claim submission (and resubmission), a claimant may hold at most 10 open claims (waiting or changes
   requested), uploads are validated by magic bytes and size like evidence, and duplicates warn rather than
   block.
8. **Every approver hears about new claims, unless they opt out.** Each new pooled claim emails every user
   who can see the pool, deduplicated per user and capped per day. Users can turn this category off (and
   others) through per-user notification preferences on the Profile page; pool emails go live only with that
   opt-out in place.

## Alternatives considered

- **Org-scoped claims (claimant picks the organization).** Simpler authorization and no cross-org surface,
  but claimants often do not know which organization pays, picking wrongly strands the claim, and the picker
  would list organization names to non-members (ADR 0009). Rejected.
- **Public claim link per organization (no sign-in).** Lowest friction, but no stable identity for payout
  details, status, threads or email; spam controls would have to carry everything; and the link leaks the
  organization. Rejected.
- **Open join (claimant becomes a restricted member).** Reuses every org-scoped mechanism, but turns every
  helper into a membership with a role, still requires knowing the organization, and makes "claimant sees
  no ledger" depend on role configuration instead of on structure. Rejected.

## Consequences

- Claims need their own tables, files, thread, events and email path: existing org-scoped tables
  (`documents`, `notification_outbox`, `email_log`, `purpose_messages`) require an `org_id` and/or a
  membership that a pooled claim and a claimant do not have.
- Pool reads are authorized per user ("approver somewhere"), not per organization; every pool query must
  project only the pool-safe fields. The pool's field list is part of the contract and tested.
- An organization learns of claims addressed to the community at large, including ones another organization
  later takes. Reviewers in organization A can see a claim that organization B approves; after the move they
  lose access to it.
- Avatar, email domain and approved-claim count are shown across organizations to every pool reviewer;
  that is the accepted price of telling same-name claimants apart.
- A new claim reaches every approver in every organization by email; the per-user opt-out, dedup and daily
  cap are what keep that from becoming a spam amplifier.
- MCP has pool-aware `claims:read` / `claims:write` scopes ([docs/mcp.md](../mcp.md#reimbursement-claims));
  user-wide grants are anchored to one organization today (`mcp_grants.org_id NOT NULL`), so a claimant with
  no membership cannot connect an MCP client until that changes (see the plan).
- Turnstile adds a public site key in `wrangler.toml` and a secret in the dashboard
  ([ADR 0007](0007-config-secrets-and-additive-migrations.md)); local development uses Cloudflare's test keys.
