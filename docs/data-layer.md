# Data access and new systems

Use the existing record and object layers. A field definition describes capabilities; it does not grant record access or replace a domain command.

## Choose the smallest existing path

Apply these steps in order:

1. **Use a built-in record when its meaning fits.** Work with the domain's repository and tools, not a second table of tasks or contacts. A built-in object is a code-owned definition of native storage, for example [`taskObject`](../packages/database/src/features/tasks/object.ts).
2. **Use extension fields for extra facts on an existing record**, where its record type enables `extensions`. Keep the entity ID and access container. [`provisionExtensionFields`](../packages/database/src/features/objects/extensions/catalog.ts) requires a human workspace admin and remains server-only. Internal [`extension read/query/patch functions`](../packages/database/src/features/objects/extensions/repository.ts) are not generic public endpoints; supported domain tools expose scalar patches explicitly.
3. **Use a custom table for a new collection of typed rows** that needs no special domain command. Use `create_table`, `query_table_rows` and `mutate_table_rows`, or the existing Tables HTTP service. Rows already have entities, table-contained access, references, activity and versions. Do not add another permission or event system.
4. **Add a native domain only when these cannot express its rules.** Examples are a lifecycle, provider ownership, membership, structural moves or side effects that need a dedicated command. Native behavior stays in that domain even when its fields appear in shared metadata.

“Built-in” is the object's identity kind; “native” describes its code-owned storage and commands. These are not separate copies of the same record. A custom table has identity `{ kind: "table", tableId }`; a native task has `{ kind: "builtin", key: "task" }`.

## Authorized request paths

```mermaid
flowchart TD
  HTTP["HTTP: validated input and authenticated scope"] --> Service["Domain service"]
  Service -->|Read| Read["Scoped repository query with access checks"]
  MCP["MCP: validated tool input and caller context"] -->|Read| ReadChecks["App, turn and tool checks; read handler"]
  ReadChecks --> Read
  Read --> Result["Authorized result"]
  Service -->|Write| HttpWrite
  MCP -->|Write| ToolChecks
  subgraph Transaction["Write transaction"]
    HttpWrite["repositories.transaction"] --> Command["Scoped domain command with access checks"]
    ToolChecks["Tool execution: app, turn, policy and request checks"] --> Handler["serverToolHandlers: authorized write handler"]
    Handler --> Command
    Command --> Effects["Data, provenance and activity; match subscriptions"]
    Effects --> Commit["Store outbox and commit"]
  end
  Commit --> Publish["Publish committed hints; readers fetch authorized state"]
```

- **HTTP:** services use `scope.repositories`, not caller-supplied identity as authority. [`createTablesService`](../apps/server/src/v1/tables/service.ts) shows `tables.get/query/row` and `repositories.transaction(...)` → `deps.publish(...)`. [`createTasksService`](../apps/server/src/v1/tasks/service.ts) shows native commands such as `repos.tasks.move(...)`.
- **MCP:** [`createMcpService`](../apps/server/src/v1/mcp/service.ts) calls `executeUserAgentTool`. Its [transaction executor](../packages/database/src/features/mcp/execution/tool-execution.ts) checks the turn, apps, policy and request ledger before calling [`serverToolHandlers`](../packages/database/src/features/mcp/handlers.ts). Every home-agent call needs the live turn ID, attempt and leased home installation. Required owner approval stores a proposal instead of executing the command.
- **Other tool callers:** [`toolCallPolicy`](../packages/contracts/src/agent-tools/tools/registry.ts) governs interfaces and external assistants. Interfaces cannot execute owner-approval tools. External assistants use their own execution/inbox context, without a desktop lease.
- **Trusted server code:** use [`RepositoryContext`](../packages/database/src/core/repository-context.ts) with resolved actor scope and [`ActorRepositories.transaction`](../packages/database/src/repositories.ts) or [`commit`](../packages/database/src/core/effects.ts) for writes. Read contexts cannot write. Never expose raw SQL access or actor provisioning as agent tools.

`ctx.requireAccess(id, "edit", { type })` returns `{ entity, container, level }`. Use `requireOpenAccess(access)` before edits to reject archived records or containers. Structural writes use `requireStructuralAccess` and guarded container claims. List queries use `ctx.readable(...)` or `readableJoinedEntity(...)`; filtering after loading inaccessible rows is not an access boundary.

Root entities are their own `access_entity_id`; children use their parent's container. Grants live on containers. Workspace-admin status does not bypass private grants. Workspace-wide contact access and human-admin resource cleanup are explicit policies, not reasons to weaken all record checks.

## Shared definitions, not generic authority

[`defineObject`](../packages/database/src/core/objects/definition.ts) validates a definition's identity, positive revision, stable field IDs, owners and code-owned bindings. Fields declare codecs, cardinality, read/write/filter/sort operations, and optional reference targets and inverse names. Metadata must never become an unchecked SQL identifier.

Use [`normalizeObjectPatch` / `prepareObjectPatch`](../packages/database/src/core/objects/changes.ts) to validate supplied fields, preserve omitted fields and detect real changes. `partitionObjectChanges` separates storage writes. A protected field requires its native command: task status, assignment, project and parent cannot be changed through a general field patch.

Use [`objectProjection`](../packages/database/src/core/objects/projection.ts) and [`compileObjectQuery`](../packages/database/src/core/objects/query.ts) for supported selections, filters and sorts. They compile field capabilities; the repository still adds organization, visibility, lifecycle, paging and storage constraints. Tables uses [`resolveDefinition` / `compileQuery`](../packages/database/src/features/tables/query/query.ts) with typed storage bindings. Do not invent a universal query endpoint or assume every field supports every operator.

[`Object discovery`](../packages/database/src/features/objects/discovery.ts) describes enabled built-ins and readable tables. It omits protected write capabilities and redacts inaccessible exact reference targets as unavailable. Discovery is not a record grant. The MCP `get_record` path adds metadata with `includeMetadata`; its domain reader still authorizes the record.

For existing records, `get_record({ recordId, includeMetadata: true })` supplies object definitions in `metadata.objects` and, for supported types, scalar extension fields, values and versions in `metadata.extensions`. Before creation, use `includeMetadata` on `list_companies` or `list_contacts`; project/task metadata supplies `metadata.project.taskExtensions` and `taskLabels`.

Supported company, contact and task tools accept [`scalarExtensionWrite`](../packages/contracts/src/agent-tools/tools/extensions.ts): `{ expectedSchemaVersion, expectedVersion, set?, clear? }`. Create tools take `{ requestId, records: [{ ..., extensions }] }`; `update_companies`, `update_contacts` and `update_tasks` take `{ requestId, updates: [{ recordId, changes: { extensions } }] }`. Use an existing positive schema version; creation uses value version `0`. `clear` accepts at most 50 field UUIDs. The [server adapter](../packages/database/src/features/mcp/record-extensions.ts) writes scalars in the native command's transaction. This contract excludes schema changes, record-reference cells and actor assignments.

### Worked path: a field versus a domain

- **Ordinary task field:** follow `dueDate`: [`taskObject`](../packages/database/src/features/tasks/object.ts) declares field ID `dueDate`, binding key `task.dueDate`, storage `tasks.dueDate` and `events: "scalar"`. [`taskObjectChanges` / `taskChanges`](../packages/database/src/features/tasks/lifecycle/changes.ts) compare the supplied value and emit `due_date_changed`. Extend storage, contracts, projection and writer together; keep the tool path `update_tasks` → `updates[].changes.dueDate`. Workspace-specific facts instead use extension UUIDs on the same task.
- **New domain:** use the existing task/project pair as the integration example, not as a table to copy. [`taskRecordTypes.task`](../packages/contracts/src/tasks/records.ts) declares `parent: "project"` and responsibility via `assignee_changed`; [`taskRecordAdapters`](../packages/database/src/features/tasks/record-adapters.ts) reads `project`, `parent` and `subtask` edges from native foreign keys. A new domain needs its own implemented registry entry, storage, commands and adapter, then the shared registration steps below. Adding an ordinary task field needs none of those new identities or relationships.

**Wire commands, not raw patches.** The [`agentWrites`](../packages/database/src/features/mcp/projects/writes.ts) handler separates scalar extensions, then [`agentActions.updateTask`](../packages/database/src/features/agent-work/actions.ts) resolves actor aliases and calls [`updateTask`](../packages/database/src/features/tasks/commands.ts). That command applies fields, handles a move and validates destination labels in one transaction. For `create_tasks` with `records[].sourceMessageId`, `agentActions.createTask` authorizes the message and project, then calls [`createTaskFromReadMessage`](../packages/database/src/features/tasks/create-from-message.ts): create the task, `recordSource`, and optionally bind the source discussion. Reuse these paths so provenance and access checks cannot drift.

## IDs, revisions and retries

- A record's `recordId` in general tools is its entity UUID, not its title or object-definition key. Tables and rows each have their own `entityId`; row `tableEntityId` identifies the parent table. Messages are not entities: use message IDs through messaging/reference APIs.
- Keep field, column and option IDs stable across renames. Native IDs such as `title` are code-owned; custom columns use the UUIDs in the table schema. Do not substitute display labels.
- Keep revisions distinct: native definition `revision`, discovery `extensionRevision`, table `schemaVersion`, and row/value `version` describe different state. Table mutations require `expectedSchemaVersion`; row updates/deletes also require `expectedVersion`. Extension patches require both schema and extension-value versions. There is no universal record revision to send to every command.
- On conflict, reread the relevant schema and values, then reconsider the intended patch. Do not retry a stale write with a guessed higher version. Table batches fail atomically.
- Use the existing [`request ledger`](../packages/database/src/core/requests/once.ts) for supported idempotent writes. MCP write contracts carry `requestId`; reuse it for a transport retry of the same intent. Do not reuse it for changed input. Replay checks current target access through the tool's `targets`, `creates` and `shows` declarations; a stored response is not permanent authority.

## Relationships and provenance

Choose one storage mechanism per relationship:

| Meaning                                                    | Existing mechanism                               |
| ---------------------------------------------------------- | ------------------------------------------------ |
| Structure, ownership or a relationship with its own fields | Domain foreign key or join table                 |
| Context between independent records                        | `entity_links` through the link repository       |
| Context involving a message                                | `message_entity_references` through context APIs |

Do not mirror a structural edge in `entity_links`. Typed table and extension reference cells use their existing domain reference storage and expose inverse edges through record adapters; do not duplicate those edges as generic links. A reference's inverse name describes navigation, not a second write.

For new records derived from messages, use [`recordSource` / `recordSources`](../packages/database/src/features/context/source.ts), which checks the source message and writes structured source references plus activity in the transaction. For records derived from records, use [`recordCreatedFrom`](../packages/database/src/core/links/repository.ts) and its `created_from` link. Keep `createdByActorEntityId` and `originTurnId` from the server context; copied prose is not provenance.

Links do not grant access, notify a recipient or authorize a future agent turn. A link write needs edit access on the changed end and view access on the other end. Related reads and backlinks must filter both ends. Cross-workspace messaging uses its dedicated sharing boundary, not relaxed organization constraints.

## Committed activity versus hints

[`recordActivity` / `recordActivities`](../packages/database/src/features/activity/activity.ts) writes durable `entity_activity` in the data transaction. It also checks responsible changes, matches subscriptions, revalidates bindings and queues authorized work. Stored actions, changed fields and any audit `changes` must describe the actual change.

Native [`objectChanges(...)`](../packages/database/src/core/objects/events.ts) is different: it builds codec-checked scalar before/after patches from values already read by the writer. `recordActivities` validates these private patches and attaches them to transaction-local events for matching; it does **not** store them in `entity_activity` or expose them in public activity. `objectOnly` is also internal matching data, not a stored audit field.

Declare event support on [`FieldBinding.events`](../packages/database/src/core/objects/api.ts): use `"scalar"` only when the native writer supplies validated scalar patches, enabling supported value conditions. Use `"changed"` when it reports a field change without scalar values, as in [calendar fields](../packages/database/src/features/calendar/objects.ts); this supports change watches, not scalar conditions. Neither grants write access. Use transaction-local `objectOnly` when new object-event coverage must not also match ordinary subscriptions; it does not suppress the stored audit.

[Normalization](../packages/database/src/features/objects/events/normalize.ts) combines audit vocabulary with these private patches into stable definition/field identities. Do not assume old activity rows can reconstruct native scalar conditions. Table row events can use the table as audit entity and the related row as subject. Keep the activity ID as receipt identity; do not add an app-specific event stream.

`ctx.effects.hint(...)` collects invalidation hints. `commit` stores outbox delivery with the write; [`createCommittedPublisher`](../apps/server/src/shared/committed.ts) publishes after commit. A hint tells a reader to fetch current authorized state. It is neither record content nor a durable audit row, notification, permission grant or substitute for activity. Rollback must discard both writes and their collected effects.

Field-bound workflows use [`bindObjectFields`](../packages/database/src/features/agent-work/subscriptions/object-bindings.ts), a server-only API for a consenting human subscription owner. [`normalizeWorkflowCondition`](../packages/database/src/features/agent-work/subscriptions/object-definitions.ts) checks supported fields and codecs. Match event-time values, not reread current state. Reuse this binding and scheduler path; there is no public binding tool. See [when agents run](agent-attention.md) for delivery rules.

## Register a new native domain

1. Load `database-table-design` before changing storage or relationships; load `mcp-tool-design` before changing agent tools or instructions. Put browser-safe contracts in `packages/contracts` and persistence in the owning database domain.
2. Register implemented entity types in the domain's `records.ts` and [`recordTypes`](../packages/contracts/src/records/registry.ts). Declare parent/sharing, apps and supported capabilities honestly. An enum member alone does not implement a domain.
3. Define entity-backed storage with organization/type-aligned foreign keys and indexes. Export it through [`schema/index.ts`](../packages/database/src/schema/index.ts), add an incremental migration and include organization purge coverage. Create roots and children through `ctx.createEntity` / `ctx.createChildEntity`, not raw shared-table inserts.
4. Define native fields beside their live storage and register discovery in [`features/objects/native.ts`](../packages/database/src/features/objects/native.ts). Reuse codecs and patch/query helpers where they fit; keep command-only fields protected. Enable extensions only with a working definition and supported storage path.
5. Add a domain [`RecordAdapter`](../packages/database/src/features/context/records/adapter.ts) to [`recordAdapters`](../packages/database/src/features/context/records/adapters.ts): structure from real foreign keys, content search or `title_only`, and status where relevant. Reuse shared links, source references, discussions and backlinks rather than adding another graph.
6. Compose actor-scoped repositories in [`repositories.ts`](../packages/database/src/repositories.ts). Add thin routes and services for the required HTTP operations. Explicitly wire general operations that dispatch by type, such as [`mcpRecordTools`](../packages/database/src/features/mcp/records/records.ts); registry flags alone do not implement them.
7. If agents need domain-specific actions, add flat tool schemas, handlers and app gating in the existing registries. Supply `requestId` and replay/proposal target declarations on writes. Put optional-app guidance in its app guide, not the general prompt. Reuse general record verbs instead of duplicating archive/delete/share tools.
8. Record meaningful activity inside the command transaction and publish its committed result. Reuse responsible-record admission, subscriptions and event normalization. Check whether the new domain needs an existing dispatch extended; do not bolt on independent permission, link, subscription or notification layers.

## Failure checks and tests

| Failure                                                                         | Required behavior                                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Wrong workspace/type, missing grant, deleted record or inaccessible related end | Deny without leaking hidden metadata; no partial write                                                              |
| Archived record/container, disabled app or protected field patch                | Reject through the existing domain/access boundary                                                                  |
| Stale schema/value version, changed request input or concurrent move/share      | Conflict or deny; preserve all unrelated values and references                                                      |
| Inaccessible reference target                                                   | Enforce target checks on writes; use the existing locked/unavailable read representation without exposing its title |
| Retry, proposal replay, duplicate activity or revoked access                    | Recheck current authority and prevent duplicate effects                                                             |
| Failed transaction or dropped hint                                              | No ghost audit/work on rollback; clients recover state by authorized reads, not hint contents                       |

Start with the owning domain's colocated tests. Useful examples are [object helpers](../packages/database/src/core/objects/objects.test.ts), [discovery](../packages/database/src/features/objects/discovery.test.ts), [extension writes](../packages/database/src/features/objects/extensions/repository.test.ts), [table mutations](../packages/database/src/features/tables/repository.test.ts), [table references](../packages/database/src/features/tables/references.test.ts) and [entity conformance](../packages/database/src/schema/entity-conformance.test.ts).

Cover grants, workspace isolation, hidden backlinks, stable IDs, sparse patches, schema/value conflicts, provenance, atomic rollback, replay after revocation and one intended subscription delivery. Test behavior and work budgets, not third-party internals. Run the smallest relevant root `bun run test` filter; use `bun run test:integration` for HTTP boundaries and `bun run test:e2e` for renderer workflows. Native session, permission and cache-removal behavior needs Electron checks. Tool or workflow evals require explicit consent; no build is needed for documentation changes.
