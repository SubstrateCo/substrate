import type { RowValues, TableColumn, TableView } from "@substrate/contracts/tables/input";

import { actors } from "../../core/actors/schema";
import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const dataTables = pgTable(
  "data_tables",
  {
    ...entityIdentity("table"),
    name: text("name").notNull(),
    schemaVersion: integer("schema_version").default(1).notNull(),
    writeVersion: integer("write_version").default(0).notNull(),
    rowCount: integer("row_count").default(0).notNull(),
    views: jsonb("views").$type<TableView[]>().default([]).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("data_tables_organization_entity_unique").on(table.organizationId, table.entityId),
    check("data_tables_name_check", sql`length(trim(${table.name})) BETWEEN 1 AND 200`),
    check("data_tables_row_count_check", sql`${table.rowCount} BETWEEN 0 AND 10000`),
  ],
);

export const tableColumns = pgTable(
  "table_columns",
  {
    id: uuid("id").notNull(),
    organizationId: text("organization_id").notNull(),
    tableEntityId: uuid("table_entity_id").notNull(),
    position: integer("position").notNull(),
    definition: jsonb("definition").$type<TableColumn>().notNull(),
  },
  (table) => [
    unique("table_columns_organization_table_id_unique").on(
      table.organizationId,
      table.tableEntityId,
      table.id,
    ),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId],
      foreignColumns: [dataTables.organizationId, dataTables.entityId],
    }).onDelete("cascade"),
  ],
);

export const tableRows = pgTable(
  "table_rows",
  {
    ...entityIdentity("table_row"),
    tableEntityId: uuid("table_entity_id").notNull(),
    values: jsonb("values").$type<RowValues>().default({}).notNull(),
    version: integer("version").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("table_rows_organization_table_entity_unique").on(
      table.organizationId,
      table.tableEntityId,
      table.entityId,
    ),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId],
      foreignColumns: [dataTables.organizationId, dataTables.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.entityId, table.tableEntityId],
      foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
    }),
    check("table_rows_values_object_check", sql`jsonb_typeof(${table.values}) = 'object'`),
  ],
);

// Actor assignments have one canonical structural representation, not copied JSONB IDs.
export const tableRowActors = pgTable(
  "table_row_actors",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    tableEntityId: uuid("table_entity_id").notNull(),
    rowEntityId: uuid("row_entity_id").notNull(),
    columnId: uuid("column_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
  },
  (table) => [
    unique("table_row_actors_cell_actor_unique").on(
      table.organizationId,
      table.rowEntityId,
      table.columnId,
      table.actorEntityId,
    ),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId, table.rowEntityId],
      foreignColumns: [tableRows.organizationId, tableRows.tableEntityId, tableRows.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId, table.columnId],
      foreignColumns: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
  ],
);

export const tableActivity = pgTable(
  "table_activity",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    tableEntityId: uuid("table_entity_id").notNull(),
    rowEntityId: uuid("row_entity_id"),
    actorEntityId: uuid("actor_entity_id").notNull(),
    action: text("action")
      .$type<
        "create_table" | "update_table" | "create_row" | "update_row" | "delete_row" | "share_table"
      >()
      .notNull(),
    requestId: uuid("request_id").notNull(),
    changes: jsonb("changes").$type<{ before: unknown; after: unknown }>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.tableEntityId],
      foreignColumns: [dataTables.organizationId, dataTables.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId, table.rowEntityId],
      foreignColumns: [tableRows.organizationId, tableRows.tableEntityId, tableRows.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    index("table_activity_page_idx").on(table.organizationId, table.tableEntityId, table.id),
    index("table_activity_request_idx").on(
      table.organizationId,
      table.tableEntityId,
      table.requestId,
    ),
  ],
);
