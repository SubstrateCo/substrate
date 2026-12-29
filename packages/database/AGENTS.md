# Database

- Read [data access and domain registration](../../docs/data-layer.md) before adding a domain. Follow `database-table-design` for schema and relationship decisions.
- Put shared primitives in `src/core/` and features in `src/features/`. Core must not import feature implementations. Export schemas from `src/schema/index.ts`. Compose repositories outside domains.

## Persistence and access

- Use `entity_id` for entity-backed records and `organization_id` for organization data. Classify exceptions in `nonEntityOrgTables` in `src/schema/entity-conformance.test.ts`.
- Enforce organization and entity type with composite foreign keys. Add leading indexes for cascading and set-null references to entities and non-actor entity tables.
- Use `RepositoryContext`, allowlist writable fields and join the caller's transaction. Keep actor provisioning and raw database access server-only.
- Use `ctx.createEntity` for roots and `ctx.createChildEntity` for children. Grant access only on containers. Move the child's container and structural references atomically.
- Check `requireAccess`, then `requireOpenAccess(access)` for edits. Use `readableJoinedEntity` when the query already joins the container. Require edit access on the changed record and view access on the link target. Links grant no access.
- Admin roles never bypass private grants. Use `requireResourceManagement` inside cleanup transactions for metadata and deletion only. Exclude personal records and DMs. Contacts remain workspace-wide. Check conversation and target access through the cross-organization sharing boundary.
- Use guarded writes, compare-and-set and unique constraints. Avoid explicit row and advisory locks. Allow `SKIP LOCKED` only for queue claims.
- Keep integration state per mailbox or calendar. Store credential references. Restrict management to owners. Call providers outside transactions; commit imported records and cursor together under the current sync lease.

## Organization purge

Delete organizations only through `purgeOrganization`. For every new organization-owned field, table or object, verify a cascade or add an explicit purge step. Release stored objects, provider sessions and external accounts. Extend the purge fixture to catch leftovers.

## Agent work

- Route work through shared admission (`admitEffect` or its wrappers). Keep decisions in `decideAdmission`. Admit message work in the message transaction. Store references; load message bodies through visibility checks.
- Only owner-authorized triggers wake agents. Keep passive thread context quiet and suppress self-events. Check routine revisions and respect owner pauses.
- Apply machine transitions atomically. Validate live attempt and device lease. Derive tool scope from server rows. Prevent steering across reset generations.
- Persist lifecycle states. Derive views, outputs and presence on read. Redact inaccessible sources and errors. Expose `origin_turn_id` only to the owner. Keep memory local to the host.
- Bind agent provenance with composite foreign keys. Accept the first answer atomically. Execute proposals once; verify action hash and target state in the execution transaction.

## Tests and migrations

- Use real PostgreSQL with `TEST_DATABASE_URL` ending in `_test`. Run serially per database. Shards use separate databases. Reuse the preload's pool and migrations; keep fixtures in `src/testing/`.
- Cover invalid references, isolation, permissions and rollback. Skip bare insert/select round trips. Measure query growth across fixture sizes.
- Generate incremental Drizzle migrations. Never rewrite applied migrations or add a custom runner. Commit enum additions before SQL uses them. Add deployment workflows only on request.
