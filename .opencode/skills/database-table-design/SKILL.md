---
name: database-table-design
description: >
  Design and change Substrate database tables and the links between records. Use
  before you add or change a table, column, foreign key, index, entity type,
  relation type, or join table in packages/database, and when you decide how two
  records connect across apps (tasks, CRM, contacts, messaging, projects): "add
  a table", "store X", "link X to Y", "new entity type", "track history", "make
  this idempotent", "where did this record come from".
---

## Philosophy

Substrate is one platform, not a set of apps that each own their data. All apps are built from the same primitives, so each record can refer to each other record. Context builds itself as people work.

The primitives:

- **Organization:** the boundary for each record, grant, and link.
- **Entity:** one identity for each record of each type (`entities`).
- **Actor:** one identity for each person and agent.
- **Access container and grants:** one permission model for all record types.
- **Relationships:** structure, `entity_links`, and `message_entity_references`.

A task made from a message keeps a reference to that message. A deal mentioned in a channel gets a backlink. A person or an agent who opens a record can follow these connections to all the related work that they are permitted to see.

Design rules that follow:

- **Join the graph.** A new record type is an entity that uses the shared identity, access, and relationship mechanisms. A table that only its own feature can reach is a defect.
- **Reuse a primitive before you add one.** A second way to link, grant, or record history splits the graph, and context queries miss part of it.
- **Capture context when the work happens.** Write the reference in the same transaction as the record.
- **Store references, not copies.** A structured reference keeps navigation, backlinks, and access checks. Copied text loses them.
- **Context never leaks.** Each connection is filtered by the reader's access on both ends.
- **Build only real connections.** Do not add placeholder types or speculative link types.

The test for a design: can a person or an agent reach this record from any related record, and does the access model decide whether they see it?

## Steps

Follow the steps in order. Most requests end at step 1 or 2 with no new table. Paths are relative to `packages/database/src`.

## 1. Check that you need a table

| Job | Use this | Not this |
| --- | --- | --- |
| Provenance | From a message: `recordSource` (`features/context/source.ts`). From a record: a `created_from` link with `recordCreatedFrom` (`core/links/repository.ts`). Both in the creating transaction | A provenance table, or a `related_to` link, for each workflow |
| Retries | `previousRequest()` and `recordRequest()` from `core/requests/once.ts`, with an operation in the domain's `requests.ts` in contracts, spread into `requestOperations` (`@substrate/contracts/requests`). Agent tool calls use the same ledger under their tool name | A request table for each workflow |
| History | `recordActivity` into `entity_activity`, with an action registered in contracts | An event table for one field, action or domain |
| Derived references | Read them from the content on each read | A table that stores what the content holds |
| Integration sync state | Columns on the feature's connection record | A generic integration or sync-state table |

## 2. Choose the relationship mechanism

Each relationship uses exactly one mechanism. Take the first row that fits.

| Question | Mechanism | Examples |
| --- | --- | --- |
| Does it define where a record belongs or who is responsible for it? Does it have its own fields? | **Structure:** a foreign key or join table in the owning domain | task → project, assignee, `crm_deal_contacts` |
| Are two entities related, but neither one belongs to the other? | **Record context:** `entity_links` | a task about a deal |
| Is one end a message? | **Message context:** `message_entity_references` | a task created from a message |

Messages are not entities, so they cannot use `entity_links`.

**`entity_links`**

- `related_to` has no direction. Store it once, in ID order, with `relatedPair()`. Write it through `linkRepository`, or in the transaction of the domain workflow that creates it.
- `blocks` and `duplicates` are task relations. Only the task domain writes them.
- `created_from` points from a new record (source) to the record a workflow created it from (target), such as a follow-up task from its contact or an interaction from its calendar event. Write it only with `recordCreatedFrom` in the creating transaction. Read it with `createdFromLink`. A person's own links stay `related_to`.
- Add a relation type only for a real feature. Add it to `relationTypes` in `core/links/schema.ts`, and give one domain its write path and type checks.

**`message_entity_references`**

The `purpose` values are independent. Removing one never removes another.

- `source`: a workflow created the record from the message. Write it with `recordSource`, which also records the `created_from_message` activity event.
- `mention`: the reference is parsed from the message body.
- `association`: a person attached the message by hand.

**All relationships**

- Do not copy a structural relationship into `entity_links`.
- Validate organization, entity type, lifecycle state, and access. Writing a link needs edit access on the record being changed and view access on the other record.
- Linking does not grant access or send notifications. Readers see a link only when they can read both ends.
- Context queries combine all three mechanisms. `related()` (`features/context/records/related.ts`) reads a record's structure edges from its adapter, its `entity_links` and its message references, and shows only records the reader can open.
- Define what happens to each relationship on deletion, restoration, and reparenting.
- A connection across organizations needs a dedicated sharing boundary. Never weaken organization-scoped grants, links, or foreign keys.

If a required connection is out of scope, report the gap. Do not build a disconnected substitute.

## 3. Place the file

- Shared primitives go in `core/<domain>/`. Feature tables go in `features/<feature>/`. Core must not import feature code.
- Name the file `schema.ts`, or `<group>.schema.ts` when the domain has more than one table group.
- Export it from `schema/index.ts`, after the files it references. Drizzle reads only that registry.

## 4. Write the table

**Columns**

- An entity-backed table has `entity_id` as its primary key and no separate `id`.
- Each organization-owned table has `organization_id`.
- A column that refers to an entity ends in `_entity_id` and names the role: `project_entity_id`, `added_by_actor_entity_id`.
- Timestamps use `{ withTimezone: true }`.
- For a small closed set of values, use `text().$type<...>()` with the union from `@substrate/contracts`, and validate external input with `z.enum` at the boundary. Do not add a `check` that limits a column to a list of values: each new value then needs a migration. `schema/value-checks.test.ts` fails on such a check. Use `pgEnum` only for a type that many tables share.
- Use a `check` for rules that types cannot express: rules across columns, lengths, ranges, formats, and the fixed value that a composite foreign key needs.
- `entities` has `created_at`, `updated_at`, and `deleted_at`. Do not repeat them on an entity-backed table.
- `entities` also holds the record header that every type shares: `title`, `archived_at` and `archived_by_actor_entity_id`, `created_by_actor_entity_id`, `origin_turn_id`, and `responsible_actor_entity_id` (an assignee or owner). Do not add title, name, display name, archive, creator, owner or assignee columns to a domain table. `schema/entity-conformance.test.ts` fails on them, on entity keys that do not start with `organization_id`, on unclassified non-entity org tables, and on unindexed cascading foreign keys to non-actor entities. Enforce the type's title length in its input validation.

**Foreign keys**

- A foreign key to an organization-owned table is composite and starts with `organization_id`. This makes a cross-organization reference impossible. The target needs a matching `unique(organization_id, <key>)`.
- Decide `onDelete` for each one. Rows that are part of the parent cascade. A reference to an actor does not.

**Root entity table**

```ts
export const projects = pgTable(
  "projects",
  {
    ...entityIdentity("project"), // entity_id, organization_id, generated entity_type
    description: text("description").default("").notNull(), // The title is on entities.
  },
  (table) => [
    // Binds the row to an entity of the correct organization and type.
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    // Lets other tables reference this one with a composite key.
    unique("projects_organization_entity_unique").on(table.organizationId, table.entityId),
  ],
);
```

**Child entity table**

A child takes its access from its parent. Add the structural foreign key, and a second one that proves the parent is the access container. See `features/tasks/tasks.schema.ts`.

```ts
// Structure: the task belongs to the project.
foreignKey({
  columns: [table.organizationId, table.projectEntityId],
  foreignColumns: [projects.organizationId, projects.entityId],
}),
// Access: the project is the task's access container.
foreignKey({
  columns: [table.organizationId, table.entityId, table.projectEntityId],
  foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
}),
```

**Join table**

A join table is not an entity. It has `organization_id`, one composite foreign key for each end, and the pair as its primary key, with no separate `id`. Copy `crm_deal_contacts` in `features/crm/schema.ts`.

**Reference cells**

When a field of one record holds references to records of any type, such as a table's record column, store each reference as a row of a join table, not as IDs in JSON. Copy `table_row_references` in `features/tables/schema.ts` and its read and write paths in `features/tables/references.ts`:

- The referenced end is a composite foreign key to `entities` (`organization_id`, `referenced_entity_id`), so it cannot cross organizations. Keep a `position` when order matters.
- A write needs edit on the record that owns the field and view on each record newly added to it. Check the allowed types and reject archived records. A reference that the writer cannot open may stay.
- A read filters each referenced record with `context.readable`. Show a record the reader cannot open as a placeholder without its title; leave out deleted records and records of disabled apps.
- Activity records the referenced IDs, never their titles.
- Register the edges in both directions as record adapter structure: outgoing on the referencing type, and incoming for every referenced type through the shared structure in `features/context/records/adapters.ts` (see `referencingRowsEdge`). `related()` checks access on both ends.

**Indexes**

Do not add an index by default. Each one slows every write. Add one only when you can name the query that needs it.

- Primary keys and `unique` constraints are already indexes on their leading columns. Check them first.
- Add an index when a new query filters or sorts a table that grows without limit, and no existing index serves it.
- PostgreSQL does not index the referencing side of a foreign key. Index it only when the parent is deleted in normal use and the child table grows large.
- Start with `organization_id` only when the query filters by organization and then sorts or ranges.
- Use a partial index only when most rows are null.

## 5. Add an entity type

An enum value alone is not an implemented domain. A new type needs all of these:

1. The value in `entityTypes` (`@substrate/contracts/records`). The `entityType` enum in `core/entities/type.ts` uses it.
2. The domain table, with `entityIdentity("<type>")`.
3. The export in `schema/index.ts`.
4. Its record type in the domain's `records.ts` in contracts, added to `recordTypes` (`@substrate/contracts/records`). `sharing: "members"` makes a root shared with the organization (`memberEditedTypes` in `core/permissions/visibility.ts`), and `apps` gates the type on optional apps (`entityAppsEnabled` in `core/permissions/app-visibility.ts`). `context: true` makes the type linkable in context views and referenceable from messages; the other flags add it to search, resource settings and interface links. `archive: true` lets people archive it, and `responsible` names its responsible role. `discuss: true` gives each record its own discussion (`ensureDiscussion` in `features/messaging/discussions.ts`), and `attach: true` lets people attach files (`entity_attachments`); set them on work records, not on containers. Lists such as `contextEntityTypes`, `discussionTypes` and `attachmentTypes` derive from these flags.
5. Its record adapter, in a `record-adapters.ts` file of its domain, spread into `recordAdapters` (`features/context/records/adapters.ts`). The map does not compile until every type has one, and every `search: true` type explicitly declares either a `contentSearch` predicate or `"title_only"`. See below for what goes in it.
6. Its icon in `entityKinds` in the web app and its page in `recordLink` (`apps/web/src/lib/navigation/record-links.ts`), if messages can reference the type.
7. Its fixture in `recordFixtures` (including `contentQuery` when its adapter has a `contentSearch` predicate), and its assignment in `assignResponsible` if it has a responsible role (`testing/records.ts`). `records.test.ts` runs the header checks on every fixture, the search, content-search, link, mention, and archive checks on every linkable type, and the discussion and attachment access checks on every type with `discuss` or `attach`.
8. Its activity actions, if it records more than the shared ones: a list and labels in the domain's `activity.ts` in contracts, next to its `records.ts`, spread into `activityActions` in `packages/contracts/src/activity/activity.ts`. Record `created` when the record is made.

**Record adapters**

Context reads (`related()` and `searchRecords` in `features/context/records/`) work the same for every type. The adapter holds only what differs (`RecordAdapter` in `features/context/records/adapter.ts`):

- `structure`: each structural edge, as a SQL query of related entity IDs, such as task to project or deal to its contacts. `related()` pages them and checks access on each ID, so the query does not.
- `contentSearch`: a condition over the type's non-title content columns, such as a description, or `"title_only"`. Search matches `entities.title` for every type, so leave the title out—and match any GIN `searchDocument(...)` index expression verbatim.
- `status`, and `messages` (records or conversations whose messages also show on this one), only when the type has them.

Do not put the title, archive state, owner, creator or location in an adapter. They come from the `entities` header; a child record's location is its access container.

## 6. Access

A table design is not complete until its write path enforces access.

- Each entity has an access container in `entities.access_entity_id`. A root is its own container. A child uses its parent's. Grants are set on containers only.
- Create a root with `context.createEntity(type, { title, responsibleActorEntityId })`. Create a child with `context.createChildEntity(type, parent, header)`, where `parent` comes from `requireAccess(parentId, "edit")`. Both write the creator and the scope's agent turn. Direct inserts into `entities`, `entity_grants`, `entity_links`, `message_entity_references`, and `entity_activity` outside their owning modules fail `architecture/owned-inserts`.
- Change a title or responsible actor with `context.updateHeader(entityId, header)` in the same transaction as the domain write. It also marks the entity as updated.
- Archive and restore with `setArchived`, and reject edits to archived records or archived containers synchronously with `requireOpenAccess(access)` (using `access.container` returned by `requireAccess`), from `core/entities/archive.ts`. Keep the domain's activity entry and message.
- Read header fields through a header alias joined to the domain row (`headerAlias`, `headerOn` in `core/entities/header.ts`), or the domain's record helper such as `taskRecord`, which keeps the API field names.
- A move updates the container and the structural references together. Do not expose raw `access_entity_id` edits.
- Filter lists with `context.readable(entityId)`, or `readableJoinedEntity(...)` from `core/permissions/visibility.ts` when the query already joins the entity and its container. Do not store admin grants.
