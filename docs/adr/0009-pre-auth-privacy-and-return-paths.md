# 0009: Pre-auth pages never name an organization; return paths travel in cookies

## Status

Accepted

## Context

PocketTrail hosts several organizations on one origin. The redesigned sign-in
flow wants to be helpful (resume the page a member was opening, explain an
expired session, keep an invitation across "Switch account"), and reviewers
proposed showing the organization on `/login` when a link carries `?org=`.
But the login page is public, error pages for organization URLs are seen by
non-members, and invitation tokens must never appear in logs, audit rows or
redirects (`src/lib/server/invitations.ts`).

## Decision

- **No organization names before sign-in or to non-members.** `/login`
  ignores `?org=` and every other hint. The session-expired notice names only a
  fixed page label ("the Ledger page", "the transaction") from
  `returnPageName()` in `src/lib/return_path.ts`, never a slug, record title or
  amount. A signed-in visitor without an active membership gets
  "You don't have access to this organization" with their own email, a switch
  account action and a link to their organizations; the organization's name is
  not shown. The invitation page is the exception: holding a valid token is
  proof of being invited, so it shows the organization, inviter and role.
- **Return paths are same-origin relative paths, validated by
  `safeReturnPath()`** (no scheme, no `//`, no backslash or control characters,
  never `/login` or `/logout`, at most 3500 characters).
- **They travel in an HttpOnly cookie (`pt_return`, 30 minutes), not a query
  string.** `requireLogin` remembers the GET page it refused; the login actions
  consume it (`takeReturn()` in `src/lib/server/sign_in.ts`). This replaces the
  OAuth-only `pt_oauth_return` cookie.
- **Invitation tokens never ride a redirect.** Resuming
  `/invitations/accept?token=…` moves the token into a separate HttpOnly cookie
  (`pt_invite`, path `/invitations`) and redirects to `/invitations/accept`.
- A stale or tampered session cookie redirects to `/login?notice=expired`; no
  cookie redirects to plain `/login`; signing out lands on
  `/login?notice=signed-out`.

## Consequences

Members return to the exact page an email linked to, and invitations survive
sign-in and account switching, without leaking which organizations exist or
putting secrets in URLs. The login page cannot greet a member by organization;
that is deliberate. Unknown organization slugs still answer 404 while existing
ones answer 403, as before.
