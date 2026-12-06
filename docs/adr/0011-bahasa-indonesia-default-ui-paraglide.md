# 0011: Bahasa Indonesia default UI with per-user English; Paraglide; MCP stays English

## Status

Accepted

## Context

PocketTrail is used by Indonesian communities, but every screen and email is hard-coded English. Organizers and approvers read the app daily, so the default should be Bahasa Indonesia, while English speakers (and this codebase's contributors) still need English. There was no translation layer, no per-user setting, and no user-level page to put one on (settings are per organization). The app runs on Cloudflare Workers (no file system at runtime, small bundle wanted), routes are bookmarked and shared, and MCP clients, audit codes and logs are machine-facing and must stay stable (ADR 0004, 0008).

## Decision

1. **Default language is Bahasa Indonesia (`id`); English (`en`) is a per-user option.** The saved choice is `users.language` (`migrations/0027_user_language.sql`: one nullable column, `CHECK` in `('id','en')`, additive per ADR 0007). `NULL` means "never chose" and renders `id`.
2. **Paraglide JS** (`@inlang/paraglide-js`) with message files `messages/{id,en}.json` (`en.json` is the source). Messages compile at build time into tree-shakable functions, so nothing is read at runtime on Workers and a page ships only the messages it calls. Generated code lives in `src/lib/paraglide/` and is not committed.
3. **No URL prefixes.** Routes are unchanged. The locale of a request is resolved by one pure, unit-tested rule (`resolveLocale`, `src/lib/i18n.ts`): signed in → the user's saved language, else `id`; signed out → the `pt_locale` cookie, then `Accept-Language`, then `id`. `src/lib/server/locale.ts` gathers the inputs, passes the result to Paraglide through a custom strategy, and sets `<html lang>`.
4. **The language switch lives on a new user-level Profile page** (`/account`, in the account menu), as a plain form POST that reloads in the new language.
5. **Emails are written for their recipient.** Every email entry point receives the recipient's locale (their saved language, default `id`, also for invitees without an account) and templates call messages with an explicit `{ locale }`. Until templates are translated `<html lang>` of an email stays `en` so it never claims a language the text is not in. (Since December 2026 every email template has Indonesian wording and `<html lang>` follows the recipient.)
6. **MCP output, code identifiers, `CONTEXT.md`, audit action codes and logs stay English.** `/mcp`, `/oauth/token`, `/healthz` and `/org-logo` skip locale resolution. Domain terms in `CONTEXT.md` remain the English vocabulary; Indonesian UI wording maps onto them without renaming code.
7. **Translation is incremental.** `messages/id.json` starts as a copy of English for each extracted key and every such key is listed in `docs/i18n.md` until real Indonesian wording replaces it (tone and word list are decided with the product owner, never guessed in code).

## Consequences

- Nothing renders blank during the migration, and the untranslated list shows what is left.
- Adding a locale later means a new `messages/<code>.json`, an entry in `LOCALES` and `project.inlang/settings.json`, and a `CHECK` migration (additive: widen via a new column or table, since SQLite cannot alter a `CHECK`).
- One extra primary-key read on `users` per signed-in page request resolves the language.
- Until someone picks English, nobody has a saved choice: from the day the Indonesian wording ships, every existing user sees Indonesian, and English readers switch it once on Profile.
- A language change takes effect on the next page load (full reload), not live in an open tab.
- Rolling back the Worker after the migration is safe: older code ignores the extra column.
