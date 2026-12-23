import type { RecordSidebarType } from "@substrate/contracts/record-sidebar";

import { actors } from "../actors/schema";
import { entities } from "../entities/schema";
import { entityType } from "../entities/type";
import { idColumn } from "../ids";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const scope = () => ({
  organizationId: text("organization_id").notNull(),
  actorEntityId: uuid("actor_entity_id").notNull(),
  entityType: entityType("entity_type").$type<RecordSidebarType>().notNull(),
});

/** Personal settings, not entities or record permissions. The revision guards concurrent edits. */
export const recordSidebarScopes = pgTable(
  "record_sidebar_scopes",
  {
    ...scope(),
    version: integer("version").default(0).notNull(),
  },
  (table) => [
    primaryKey({
      name: "record_sidebar_scopes_pk",
      columns: [table.organizationId, table.actorEntityId, table.entityType],
    }),
    foreignKey({
      name: "record_sidebar_scopes_actor_fk",
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
  ],
);

export const recordSidebarSections = pgTable(
  "record_sidebar_sections",
  {
    ...scope(),
    id: idColumn(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
  },
  (table) => [
    foreignKey({
      name: "record_sidebar_sections_scope_fk",
      columns: [table.organizationId, table.actorEntityId, table.entityType],
      foreignColumns: [
        recordSidebarScopes.organizationId,
        recordSidebarScopes.actorEntityId,
        recordSidebarScopes.entityType,
      ],
    }).onDelete("cascade"),
    unique("record_sidebar_sections_owner_unique").on(
      table.organizationId,
      table.actorEntityId,
      table.entityType,
      table.id,
    ),
    uniqueIndex("record_sidebar_sections_name_unique").on(
      table.organizationId,
      table.actorEntityId,
      table.entityType,
      sql`lower(${table.name})`,
    ),
    check(
      "record_sidebar_sections_name_check",
      sql`length(trim(${table.name})) BETWEEN 1 AND 80 AND ${table.name} = trim(${table.name})`,
    ),
    check("record_sidebar_sections_position_check", sql`${table.position} >= 0`),
  ],
);

export const recordSidebarItems = pgTable(
  "record_sidebar_items",
  {
    ...scope(),
    recordEntityId: uuid("record_entity_id").notNull(),
    sectionId: uuid("section_id"),
    sidebarSortKey: text("sidebar_sort_key"),
  },
  (table) => [
    primaryKey({
      name: "record_sidebar_items_pk",
      columns: [table.organizationId, table.actorEntityId, table.entityType, table.recordEntityId],
    }),
    foreignKey({
      name: "record_sidebar_items_scope_fk",
      columns: [table.organizationId, table.actorEntityId, table.entityType],
      foreignColumns: [
        recordSidebarScopes.organizationId,
        recordSidebarScopes.actorEntityId,
        recordSidebarScopes.entityType,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "record_sidebar_items_record_fk",
      columns: [table.organizationId, table.recordEntityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      name: "record_sidebar_items_section_fk",
      columns: [table.organizationId, table.actorEntityId, table.entityType, table.sectionId],
      foreignColumns: [
        recordSidebarSections.organizationId,
        recordSidebarSections.actorEntityId,
        recordSidebarSections.entityType,
        recordSidebarSections.id,
      ],
    }),
    index("record_sidebar_items_record_idx").on(
      table.organizationId,
      table.recordEntityId,
      table.entityType,
    ),
  ],
);
