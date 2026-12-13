# 0015: ManagePurposes split from DocumentTransactions; ManageProjects requires ManagePurposes

## Status

Accepted. Build spec: [docs/projects.md](../projects.md).

## Context

`DocumentTransactions` currently covers allocating transactions, evidence, and also creating, renaming and deleting purposes, notes and responsible members. Projects add structure above purposes, and moving purposes into projects should not be open to everyone who merely documents transactions. Creating and shaping purposes is a different trust level from allocating to existing ones.

## Decision

1. **New permission `ManagePurposes`**: create, rename and delete purposes, edit their notes and set responsible members. `DocumentTransactions` keeps allocating to existing purposes and attaching evidence.
2. **New permission `ManageProjects`**: create, edit and delete projects, move purposes in and out, set Pretix link and manual figures, store the ticketing credential and run the sync.
3. **`ManageProjects` requires `ManagePurposes`.** A role cannot hold the first without the second; the role editor enforces both directions (granting ManageProjects adds ManagePurposes, removing ManagePurposes removes ManageProjects).
4. **Migration**: every role that has `DocumentTransactions` gains `ManagePurposes`, and every role that has `ManageRoles` gains `ManageProjects` (and so `ManagePurposes` if missing). Existing behavior is preserved.
5. Anyone with `ViewTransactions` sees projects read-only.
6. MCP writes need the matching permission in that organization in addition to the scope ([ADR 0004](0004-user-wide-mcp-live-per-org-isolation.md)).

## Alternatives considered

- **Keep purpose management under DocumentTransactions.** Anyone who documents could regroup purposes into projects, or the project permission would be meaningless. Rejected.
- **Let ManageProjects stand alone.** Moving purposes into a project and creating purposes inside it are tied; a role with one but not the other is confusing. Rejected.

## Consequences

- Role editor, permission checks, purpose service and MCP tool authorization change together; tests cover both enforcement directions.
- Existing roles keep working through the migration; it is additive ([ADR 0007](0007-config-secrets-and-additive-migrations.md)).
- Custom roles created later can give allocate-only access without purpose management.
