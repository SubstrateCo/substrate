import type { InterfaceDefinition } from "@substrate/contracts/interfaces";

import { actors } from "../../core/actors/schema";
import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { entityType } from "../../core/entities/type";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const interfaces = pgTable(
  "interfaces",
  {
    ...entityIdentity("interface"),
    // The row argument prevents eager evaluation of a newly added enum label during migration.
    entityType: entityType("entity_type")
      .generatedAlwaysAs(sql`public.interface_entity_type(entity_id)`)
      .notNull(),
    description: text("description").default("").notNull(),
    currentVersion: integer("current_version").default(1).notNull(),
  },
  (table) => [
    unique("interfaces_organization_entity_unique").on(table.organizationId, table.entityId),
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    check("interfaces_description_check", sql`length(${table.description}) <= 1000`),
    check("interfaces_version_check", sql`${table.currentVersion} > 0`),
  ],
);

/** Published definition content, addressed by immutable revision rather than an audit history. */
export const interfaceVersions = pgTable(
  "interface_versions",
  {
    organizationId: text("organization_id").notNull(),
    interfaceEntityId: uuid("interface_entity_id").notNull(),
    version: integer("version").notNull(),
    definition: jsonb("definition").$type<InterfaceDefinition>().notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.interfaceEntityId, table.version] }),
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
