import { dataTables } from "../../tables/schema";
import type { FieldWatch, ValueCondition } from "./object-conditions";
import { agentSubscriptions } from "./subscriptions.schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** Internal narrowing of an existing, owner-authorized subscription. Never a second runner. */
export const agentObjectBindings = pgTable(
  "agent_object_bindings",
  {
    subscriptionId: uuid("subscription_id").notNull(),
    organizationId: text("organization_id").notNull(),
    revision: integer("revision").notNull(),
    subscriptionRevision: integer("subscription_revision").notNull(),
    activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
    definitionId: text("definition_id").notNull(),
    /** Nullable FK scope: deleting a definition clears the live link, not the fail-closed binding. */
    definitionOrganizationId: text("definition_organization_id"),
    /** Tables use their secured definition entity; built-ins have no definition entity. */
    definitionEntityId: uuid("definition_entity_id"),
    fields: jsonb("fields").$type<FieldWatch[]>().notNull(),
    conditions: jsonb("conditions").$type<ValueCondition[]>().notNull(),
    disabledReason: text("disabled_reason"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.subscriptionId] }),
    foreignKey({
      columns: [table.organizationId, table.subscriptionId],
      foreignColumns: [agentSubscriptions.organizationId, agentSubscriptions.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.definitionOrganizationId, table.definitionEntityId],
      foreignColumns: [dataTables.organizationId, dataTables.entityId],
    }).onDelete("set null"),
    index("agent_object_bindings_definition_idx").on(
      table.definitionOrganizationId,
      table.definitionEntityId,
    ),
    check(
      "agent_object_bindings_revision_check",
      sql`${table.revision} > 0 AND ${table.subscriptionRevision} > 0`,
    ),
    check("agent_object_bindings_fields_check", sql`jsonb_array_length(${table.fields}) > 0`),
    check(
      "agent_object_bindings_definition_check",
      sql`(${table.definitionOrganizationId} is null) = (${table.definitionEntityId} is null)
        and (${table.definitionEntityId} is null or (
          ${table.definitionOrganizationId} = ${table.organizationId}
          and ${table.definitionId} = ${table.definitionEntityId}::text
        ))`,
    ),
  ],
);
