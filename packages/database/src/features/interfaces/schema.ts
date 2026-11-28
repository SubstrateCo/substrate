import type { InterfaceDefinition } from "@substrate/contracts/interfaces/definition";

import { actors } from "../../core/actors/schema";
import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const interfaces = pgTable(
  "interfaces",
  {
    ...entityIdentity("interface"),
    name: text("name").notNull(),
    description: text("description").default("").notNull(),
    currentVersion: integer("current_version").default(1).notNull(),
  },
  (table) => [
    unique("interfaces_organization_entity_unique").on(table.organizationId, table.entityId),
    // Binds the row to an entity of the same organization and type.
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    check("interfaces_name_check", sql`length(trim(${table.name})) BETWEEN 1 AND 200`),
    check("interfaces_description_check", sql`length(${table.description}) <= 1000`),
  ],
);

/** Every published definition. A version never changes, so viewers can cache it by number. */
export const interfaceVersions = pgTable(
  "interface_versions",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    interfaceEntityId: uuid("interface_entity_id").notNull(),
    version: integer("version").notNull(),
    definition: jsonb("definition").$type<InterfaceDefinition>().notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("interface_versions_interface_version_unique").on(
      table.organizationId,
      table.interfaceEntityId,
      table.version,
    ),
    foreignKey({
      columns: [table.organizationId, table.interfaceEntityId],
      foreignColumns: [interfaces.organizationId, interfaces.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check("interface_versions_version_check", sql`${table.version} > 0`),
  ],
);
