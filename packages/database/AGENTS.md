# Database package

See [Data access and new systems](../../docs/data-layer.md) for the built-in/custom/native decision, authorized read/write paths, and domain registration checklist. Reuse its shared access, relationship, activity and subscription boundaries.

## Layout

- Put shared primitives in `src/core/<domain>/`: authentication, organizations, actors, entities, permissions, contacts, and links.
- Put feature code in `src/features/<feature>/`, such as email, calendar, messaging, tasks, CRM, and files.
- Each domain owns its table definitions, repositories, input contracts, and colocated tests. Split them into focused files as the domain grows.
- Core must not import feature implementations. Features may depend on core and on explicit references to other features.
- `src/schema/index.ts` is the schema export registry for Drizzle and applications. Keep repository composition outside individual domains.
- Keep shared test fixtures in `src/testing/`. Do not create a separate tree of test files.

## Shared primitives and feature composition

Arrows mean **“used by”**, not table ownership.

```mermaid
flowchart BT
    Foundation["Shared foundations<br/>Identity · Organizations · Entities<br/>Permissions · Links"]

    Messaging["Messaging"]
    Contacts["Contacts · Companies & interactions"]
    Files["Files & storage"]
    Tasks["Projects & tasks"]

    Chat["Chat"]
    Agents["Agent conversations"]
    CRM["CRM<br/>Deals · Pipeline"]

    Foundation --> Messaging
    Foundation --> Contacts
    Foundation --> Files
    Foundation --> Tasks
    Foundation --> CRM

    Messaging --> Chat
    Messaging --> Agents
    Messaging -->|"Record discussions"| Tasks
    Messaging -->|"Source context"| CRM

    Contacts -->|"Contacts & timelines"| CRM
    Tasks -->|"Follow-ups"| CRM

    Files -->|"Attachments"| Messaging
    Files -->|"Attachments"| Tasks
```

## Persistence and access

- Entity-backed tables use `entity_id`; organization-owned records require `organization_id`. Every organization-owned table must be either an entity-backed table or explicitly classified in `nonEntityOrgTables` in `src/schema/entity-conformance.test.ts`.
- Enforce organization and entity-type alignment with composite foreign keys. Every `ON DELETE CASCADE` or `ON DELETE SET NULL` foreign key to `entities` or a non-actor entity table must have a matching leading index on the referencing side.
- Every entity has an access container in `entities.access_entity_id`: a root is its own container, and a child uses its parent's. Set grants on containers only. Create roots and children through `ctx.createEntity` / `ctx.createChildEntity` (`architecture/owned-inserts` blocks raw inserts into `entities`, `entity_grants`, `entity_links`, `message_entity_references`, and `entity_activity`). Moving a child must update its container and structural references together; do not expose raw `access_entity_id` edits.
- `requireAccess` returns `{ entity, container, level }`. Reject edits to archived records or archived containers synchronously with `requireOpenAccess(access)` instead of issuing a second query. When a query already joins the entity and its container, filter visibility with `readableJoinedEntity(...)` instead of calling `ctx.readable(...)`.
- Repositories take `RepositoryContext`, whitelist writable fields, check actor access, and participate in caller transactions.
- Design writes without explicit locks: no `FOR UPDATE`/`FOR SHARE` or advisory locks. Use guarded writes, compare-and-set on a version, and unique constraints; `SKIP LOCKED` is allowed only to claim queued work.
- Derive actor scope from authenticated server context, not request-supplied identity fields.
- Organization roles do not grant access to private resources. `readableCondition` and `entityAccessLevel` use explicit container grants, including for admins and their agents. Contacts remain workspace-wide: members edit and admins manage. Human admins use `features/resources` for root metadata and cleanup, authorized by `requireResourceManagement` inside the write transaction; this is not `AuthorizedAccess` and cannot authorize content, sharing, or self-joining. Messaging resource owners manage membership; host admins may delete channels and groups without reading them. Personal records and DMs are excluded from cleanup.
- Raw database access and actor provisioning are trusted server-only APIs. Do not expose them as agent tools.
- Keep integration tables feature-specific. Store connection and sync state together per mailbox or calendar; do not add generic integration or separate sync-state tables without a concrete need.
- Store credential references, not secrets, in feature integration records. Restrict management reads and writes to resource owners.
- Keep provider network calls outside database transactions. Commit imported records and their sync cursor in one repository transaction, using the current sync lease.
- Cross-organization channels and messaging references require a dedicated sharing boundary that checks conversation and target-entity access. Never weaken organization-scoped grants, links, or foreign keys.

## Organization purge

- `purgeOrganization` in `src/features/organization-purge/` is the only way to delete an organization. It must remove every row and every stored object that belongs to the organization.
- When you add a table, a column, or a stored object that holds organization data, decide in the same change how the purge removes it: a cascade from `organization` or from a purged parent, or an explicit step in the purge. A no-action or set-null foreign key that a purge must cross needs an explicit step.
- Resources outside PostgreSQL (stored objects, provider sessions, external accounts) never cascade. Add their release to the purge, and keep object keys under the organization prefix where you can.
- Add the new data to the purge fixture. The purge test must fail if rows or objects of a purged organization remain.

## Relationships and context

Load the `database-table-design` skill before you add or change a table, relationship, entity type, or relation type. It has the decision steps and table templates. These rules always apply:

- Every relationship uses exactly one of three mechanisms. Take the first one that fits:
  1. **Structure:** a domain foreign key or join table, when the relationship defines where a record belongs, who is responsible for it, or has its own fields.
  2. **Record context:** `entity_links`, when two entities are related but neither one belongs to the other.
  3. **Message context:** `message_entity_references`, when one end is a message. Messages are not entities.
- Do not add a table for provenance, retries, history, or derived references. Use `recordSource` for a record made from a message, a `created_from` link (`recordCreatedFrom`) for a record made from another record, `core/requests/once.ts`, `recordActivity` into `entity_activity`, and the content itself.
- Do not copy a structural relationship into `entity_links`.
- Writing a link needs edit access on the record being changed and view access on the other record. Linking does not grant access or send notifications. Readers see a link only when they can read both ends.
- An entity-type enum value is not an implemented domain. Do not create placeholder entities for unsupported feature types.

## Agent work

- Load `mcp-tool-design` before changing MCP tools or handlers; follow `packages/contracts/src/agent-tools/AGENTS.md` for tool and policy rules.
- The server owns agent control data: `agent_sessions`, `agent_work_items` (the queue), `agent_turns` (lifecycle, lease, summary) and `agent_routines`. Hosts keep native sessions, transcripts and handoffs. Status and turn outputs are derived on read; do not store them.
- Create every work item through `admit()` in `features/agent-work/admission/admission.ts`, and put every rule in the pure `decideAdmission`, including passive `thread_context` and host-submitted items. `routeMessage` is the entry point inside the transaction that inserts the message. The activity writer admits `record_event` items when a record's creation or responsible change names an agent (`features/agent-work/admission/record-events.ts`); the type's `responsible.changed` action in the record registry marks that change. Items hold references and server-owned text only, never message bodies; the host reads bodies through the visibility-checked sources query. The trigger registry alone chooses an item's lane.
- Only owner-authorized work wakes an agent: owner messages, answers and approvals, approved routines, and responsibility or subscription rules. Other people's and agents' thread messages are passive context unless an authorized subscription or direct handoff admits them. Subscriptions match people and other agents alike; self-events remain suppressed.
- Change session, item and turn statuses only through a machine event's compare-and-set. `SKIP LOCKED` is used only to claim queued items; the live-folder unique index arbitrates concurrent claims.
- A claim leases each turn to the claiming device. Host calls on a turn require the live turn, its attempt, and the lease of the calling device. Reach an agent's home only through `homeDeviceOf` and the homed-agent queries in `features/agent-work/device/device.ts`.
- MCP calls load the server turn named by `TurnContext` (`features/mcp/execution/turn.ts`). Origin, destination, session key, mode and handoff come from the turn and session rows, never from the caller.
- Routine tools are server tools (`features/mcp/agent-work/agent-work.ts`). Authorized creates and edits set `approved_revision = revision` without a second approval; stale revisions never fire. Owner pauses require fresh verified owner input to resume; agents may resume their own pauses. The scheduler (`features/agent-work/routines/scheduler.ts`) fires due routines through `admit()`.
- Owner commands (`features/agent-work/owner/commands.ts`) change turns, items and sessions with the same machine events as the host, and hint the owner's audience, which also reaches the home host. Retry and start-fresh lease the turn to the agent's home device. Start-fresh and new-topic grow `agent_sessions.reset_generation`; steered input never joins a turn from an older generation.
- Owner views (`features/agent-work/owner/views.ts`) hide the place, key, references, activity and errors of work whose conversation the owner cannot open now. Turn outputs are derived from `messaging_messages.origin_turn_id`, `agent_requests.turn_id` and `entities.origin_turn_id`, which every record type writes. A turn's source messages are rows in `agent_turn_source_messages`, and its request anchors come from its work items and their requests (`features/agent-work/turns/turn-sources.ts`).
- A memory review is a `reflect` item in the agent's `memory` session, which has its own folder key and never holds the main folder. Admission takes it only from the agent's home device, one pending or live review per workspace and agent; a failed cursor may be submitted again, a completed one may not. Its turns call no server tool, stay quiet when they fail, and need the owner only after three failures in a row. The server stores no agent memory: entries live in the host's local store.
- Agent presence (`features/agent-work/presence/presence.ts`) is derived on read from running and waiting turns and never stored. It shows other people's agents to every reader of the conversation, with safe fields only: no turn, session, activity, request or error.
- Disabling an agent ends its live turns; deleting it also drops its queue and stops its routines (`features/agent-work/turns/stop.ts`).
- Answer requests with compare-and-set: the first answer wins.
- Execute a proposal exactly once. Bind it to its action hash and the target state recorded when it was proposed, and check both in the transaction that runs the action.
- Bind agent provenance with composite foreign keys: the actor must belong to the user agent and organization.
- Redact request and status views once the owner loses access to their conversation. Return `origin_turn_id` only to the agent's owner.

## Tests and migrations

- Test repositories and constraints against real PostgreSQL. `TEST_DATABASE_URL` must name a dedicated database ending in `_test`.
- Run `bun run test` from the repository root to use the package's Bun configuration and preload.
- The preload migrates once and shares one pool. Fixtures may reset and insert data, but must not recreate schemas, tables, or indexes.
- Run database tests serially. Concurrency tests may use multiple connections; parallel test files require separate databases.
- Cover invalid references, organization isolation, permission levels, safe links, and transaction rollback for each new domain.
- Test the result and the specific regression: compare query growth across fixture sizes, bound rows visited, or verify unchanged rows were not rewritten. Reserve exact query counts for behavior that requires them. Use repeated latency measurements for speed comparisons, not CI timing thresholds.
- Generate incremental migrations. Do not rewrite applied migrations.
- Use Drizzle's PostgreSQL migrator. Do not write a custom migration runner, migration-history table, or migration execution logic.
- Commit PostgreSQL enum additions before later SQL uses them. Plan enum changes around Drizzle's migration transaction boundaries.
- Do not add deployment workflows unless requested.
