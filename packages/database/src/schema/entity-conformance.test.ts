import { entityTypes, recordTypes } from "@substrate/contracts/records";

import * as schema from "./index";
import { expect, test } from "bun:test";
import { is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";

const dialect = new PgDialect();
const render = (value: SQL) => dialect.sqlToQuery(value).sql;
const tables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableConfig(table));
const columnNames = (columns: { name: string }[]) => columns.map((column) => column.name).join();

/** Entity-backed tables: an `entity_type` column and `entity_id` as the primary key. */
const entityTables = tables.filter(
  (table) =>
    table.name !== "entities" &&
    table.columns.some((column) => column.name === "entity_type") &&
    columnNames(table.columns.filter((column) => column.primary)) === "entity_id",
);

/** The entity type a table holds, from its generated `entity_type` or its type check. */
function tableEntityType(table: (typeof tables)[number]) {
  const column = table.columns.find((value) => value.name === "entity_type")!;
  const generated = column.generated?.as;
  const source = [
    ...(is(generated, SQL) ? [render(generated)] : []),
    ...table.checks.map((check) => render(check.value)),
  ].join(" ");
  if (
    table.name === "interfaces" &&
    is(generated, SQL) &&
    render(generated) === "public.interface_entity_type(entity_id)"
  )
    return "interface";
  return /'(\w+)'(?:::entity_type)?/.exec(
    source.replace(/.*entity_type"?(?:::text)? = /s, ""),
  )?.[1];
}

/**
 * Child entities are referenced with their parent, so their unique key names the parent too.
 * Each entry gives the reason.
 */
const childKeys = {
  table_rows:
    "A row is referenced within its table with (organization_id, table_entity_id, entity_id).",
} satisfies Record<string, string>;

/** `*_entity_id` columns whose organization column has another name. Each entry gives the reason. */
const otherOrganizationColumns = {
  "agent_object_bindings.definition_entity_id":
    "The checked, nullable definition_organization_id preserves a fail-closed binding after definition deletion.",
  "entity_attachments.added_by_actor_entity_id":
    "The file's organization (file_organization_id) binds the actor who attached it.",
  "meeting_calls.host_actor_entity_id":
    "The channel's approved external host is bound to host_organization_id.",
  "meeting_endpoints.actor_entity_id":
    "Explicit channel sharing admits humans bound to actor_organization_id.",
  "meeting_rings.caller_actor_entity_id":
    "The approved channel caller is bound to caller_organization_id.",
  "meeting_rings.target_actor_entity_id":
    "The approved channel recipient is bound to target_organization_id.",
  "notifications.actor_entity_id":
    "An actor in an explicitly shared conversation is bound to actor_organization_id.",
  "notifications.reaction_actor_entity_id":
    "A reactor in an explicitly shared conversation is bound to reaction_actor_organization_id.",
} satisfies Record<string, string>;

/** Header column names that an entity-backed table may still declare. Each entry gives the reason. */
const headerColumnExceptions = {
  "calendars.owner_actor_entity_id":
    "The credential owner who syncs the calendar is structure, not a responsibility.",
} satisfies Record<string, string>;

const headerColumns = [
  "title",
  "name",
  "display_name",
  "archived_at",
  "created_by_actor_entity_id",
  "owner_actor_entity_id",
  "assignee_actor_entity_id",
];

/**
 * Organization-owned tables that are intentionally not entities. Every new domain record should be
 * an entity with `entityIdentity(...)` instead; only add a table here when it is a join/child
 * attribute table, messaging primitive, runtime queue/transport state, or org setting.
 */
type NonEntityCategory =
  | "shared_primitive"
  | "join_or_child_attribute"
  | "messaging_primitive"
  | "agent_runtime"
  | "meeting_webrtc"
  | "auth_billing_ops"
  | "integration_or_setting";

const nonEntityOrgTables = {
  inbox_zero_configs: "integration_or_setting",
  inbox_zero_sources: "join_or_child_attribute",
  interface_versions: "join_or_child_attribute",
  record_sidebar_scopes: "integration_or_setting",
  record_sidebar_sections: "integration_or_setting",
  record_sidebar_items: "join_or_child_attribute",
  // Shared platform primitives
  entity_activity: "shared_primitive",
  entity_attachments: "shared_primitive",
  entity_grants: "shared_primitive",
  entity_links: "shared_primitive",
  idempotent_requests: "shared_primitive",
  message_entity_references: "shared_primitive",
  notifications: "shared_primitive",
  access_requests: "shared_primitive",
  stored_files: "shared_primitive",
  file_uploads: "shared_primitive",
  // Structural join & child attribute tables
  calendar_event_attendees: "join_or_child_attribute",
  contact_addresses: "join_or_child_attribute",
  contact_affiliations: "join_or_child_attribute",
  contact_identifiers: "join_or_child_attribute",
  contact_urls: "join_or_child_attribute",
  discussion_agent_defaults: "join_or_child_attribute",
  entity_labels: "join_or_child_attribute",
  object_extension_schemas: "integration_or_setting",
  object_extension_fields: "join_or_child_attribute",
  object_extension_values: "join_or_child_attribute",
  object_extension_references: "join_or_child_attribute",
  object_variant_catalogs: "integration_or_setting",
  object_variant_records: "join_or_child_attribute",
  table_columns: "join_or_child_attribute",
  table_row_actors: "join_or_child_attribute",
  table_row_references: "join_or_child_attribute",
  // Messaging primitives (high volume / cross-org boundary)
  messaging_connections: "messaging_primitive",
  messaging_conversations: "messaging_primitive",
  messaging_participants: "messaging_primitive",
  messaging_read_exceptions: "messaging_primitive",
  messaging_read_positions: "messaging_primitive",
  messaging_sharing_events: "messaging_primitive",
  messaging_sidebar_sections: "messaging_primitive",
  messaging_thread_followers: "messaging_primitive",
  messaging_thread_read_positions: "messaging_primitive",
  // Agent runtime & owner-private agent config
  agent_pushes: "agent_runtime",
  agent_requests: "agent_runtime",
  agent_routines: "agent_runtime",
  agent_sessions: "agent_runtime",
  agent_subscriptions: "agent_runtime",
  agent_object_bindings: "agent_runtime",
  agent_turn_source_messages: "agent_runtime",
  agent_turns: "agent_runtime",
  agent_work_items: "agent_runtime",
  external_inbox_items: "agent_runtime",
  user_agents: "agent_runtime",
  // Ephemeral WebRTC meeting & usage state
  meeting_calls: "meeting_webrtc",
  meeting_connections: "meeting_webrtc",
  meeting_demands: "meeting_webrtc",
  meeting_endpoints: "meeting_webrtc",
  meeting_rings: "meeting_webrtc",
  meeting_tracks: "meeting_webrtc",
  meeting_usage_sessions: "meeting_webrtc",
  // Auth, membership, billing, audit, and storage accounting
  connection_invitations: "auth_billing_ops",
  invitation: "auth_billing_ops",
  member: "auth_billing_ops",
  operator_billing_audit: "auth_billing_ops",
  operator_flag_audit: "auth_billing_ops",
  organization_billing: "auth_billing_ops",
  organization_connections: "auth_billing_ops",
  organization_storage: "auth_billing_ops",
  workspace_schemas: "auth_billing_ops",
  // Feature settings, flags, preferences, and MCP integration config
  managed_mcp_assignments: "integration_or_setting",
  managed_mcp_connections: "integration_or_setting",
  managed_mcp_grants: "integration_or_setting",
  managed_mcp_oauth_states: "integration_or_setting",
  member_feature_flags: "integration_or_setting",
  notification_workspace_preferences: "integration_or_setting",
  organization_apps: "integration_or_setting",
  organization_feature_flags: "integration_or_setting",
  presence_preferences: "integration_or_setting",
} as const satisfies Record<string, NonEntityCategory>;

test("entity-backed tables bind their entity and can be referenced by organization", () => {
  const problems = entityTables.flatMap((table) => {
    const bound = table.foreignKeys.some((key) => {
      const reference = key.reference();
      return (
        getTableConfig(reference.foreignTable).name === "entities" &&
        columnNames(reference.columns) === "organization_id,entity_id,entity_type"
      );
    });
    const referable =
      Object.hasOwn(childKeys, table.name) ||
      table.uniqueConstraints.some(
        (unique) => columnNames(unique.columns) === "organization_id,entity_id",
      );
    return [
      ...(bound ? [] : [`${table.name} has no (organization_id, entity_id, entity_type) key`]),
      ...(referable ? [] : [`${table.name} has no unique (organization_id, entity_id)`]),
    ];
  });
  expect(problems).toEqual([]);
  for (const name of Object.keys(childKeys))
    expect(entityTables.map((table) => table.name)).toContain(name);
});

test("entity references in organization-owned tables start their key with organization_id", () => {
  const problems = tables.flatMap((table) => {
    if (!table.columns.some((column) => column.name === "organization_id")) return [];
    return table.columns
      .filter((column) => column.name.endsWith("_entity_id"))
      .filter((column) => !Object.hasOwn(otherOrganizationColumns, `${table.name}.${column.name}`))
      .filter(
        (column) =>
          !table.foreignKeys.some((key) => {
            const columns = key.reference().columns.map((value) => value.name);
            return columns[0] === "organization_id" && columns.includes(column.name);
          }),
      )
      .map((column) => `${table.name}.${column.name}`);
  });
  expect(problems).toEqual([]);
  for (const name of Object.keys(otherOrganizationColumns)) {
    const [tableName, column] = name.split(".");
    expect(
      tables.find((table) => table.name === tableName)?.columns.map((value) => value.name),
    ).toContain(column);
  }
});

test("entity-backed tables leave the record header to entities", () => {
  const declared = entityTables.flatMap((table) =>
    table.columns
      .filter((column) => headerColumns.includes(column.name))
      .map((column) => `${table.name}.${column.name}`),
  );
  expect(declared.filter((name) => !Object.hasOwn(headerColumnExceptions, name))).toEqual([]);
  expect(declared).toEqual(expect.arrayContaining(Object.keys(headerColumnExceptions)));
});

test("every entity type has a record type and, except actors, a domain table", () => {
  const stored = new Set(entityTables.map(tableEntityType));
  expect(entityTypes.filter((type) => !Object.hasOwn(recordTypes, type))).toEqual([]);
  expect(entityTypes.filter((type) => type !== "actor" && !stored.has(type))).toEqual([]);
  expect(
    [...stored].filter((type) => !type || !entityTypes.some((value) => value === type)),
  ).toEqual([]);
});

test("every organization-owned table is either an entity or explicitly classified as a non-entity", () => {
  const entityNames = new Set(entityTables.map((table) => table.name));
  const actual = tables
    .filter(
      (table) =>
        table.name !== "entities" &&
        !entityNames.has(table.name) &&
        table.columns.some((column) => column.name === "organization_id"),
    )
    .map((table) => table.name);
  const unlisted = actual.filter((name) => !Object.hasOwn(nonEntityOrgTables, name));
  const stale = Object.keys(nonEntityOrgTables).filter((name) => !actual.includes(name));
  expect(unlisted).toEqual([]);
  expect(stale).toEqual([]);
});

test("cascading foreign keys to non-actor entities have a leading index on the referencing side", () => {
  const entityNames = new Set(entityTables.map((table) => table.name));
  const targets = new Set(["entities", ...[...entityNames].filter((name) => name !== "actors")]);
  const unindexed: string[] = [];
  for (const table of tables) {
    const indexes: string[][] = [];
    const primary = table.columns.filter((column) => column.primary).map((column) => column.name);
    if (primary.length) indexes.push(primary);
    for (const key of table.primaryKeys) indexes.push(key.columns.map((column) => column.name));
    for (const unique of table.uniqueConstraints)
      indexes.push(unique.columns.map((column) => column.name));
    for (const index of table.indexes) {
      if (index.config.method && index.config.method !== "btree") continue;
      indexes.push(
        index.config.columns.map((column) =>
          "name" in column ? (column.name ?? "__expr__") : "__expr__",
        ),
      );
    }
    for (const key of table.foreignKeys) {
      if (key.onDelete !== "cascade" && key.onDelete !== "set null") continue;
      const reference = key.reference();
      const targetName = getTableConfig(reference.foreignTable).name;
      if (!targets.has(targetName)) continue;
      const columns = reference.columns.map((column) => column.name);
      if (entityNames.has(table.name) && targetName === "entities" && columns.includes("entity_id"))
        continue;
      const nonConst = columns.filter(
        (column) => !column.endsWith("_type") && column !== "access_entity_id",
      );
      const entityCols = nonConst.filter(
        (column) => column.endsWith("entity_id") && column !== "organization_id",
      );
      const covered = indexes.some((index) => {
        if (!index.length) return false;
        if (index.length >= nonConst.length) {
          const prefix = new Set(index.slice(0, nonConst.length));
          if (nonConst.every((column) => prefix.has(column))) return true;
        }
        return entityCols.some(
          (col) => index[0] === col || (index[0] === "organization_id" && index[1] === col),
        );
      });
      if (!covered) unindexed.push(`${table.name}(${columns.join(", ")}) -> ${targetName}`);
    }
  }
  expect(unindexed).toEqual([]);
});
