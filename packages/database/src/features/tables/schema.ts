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
  unique,
  uuid,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";

export const dataTables = pgTable(
  "data_tables",
  {
    ...entityIdentity("table"),
    schemaVersion: integer("schema_version").default(1).notNull(),
    writeVersion: integer("write_version").default(0).notNull(),
    rowCount: integer("row_count").default(0).notNull(),
    views: jsonb("views").$type<TableView[]>().default([]).notNull(),
    /** The column whose cell is each row's title. Only `primaryColumnTypes` can title rows. */
    primaryColumnId: uuid("primary_column_id"),
  },
  // The return type is written out because `table_columns` also references `data_tables`.
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("data_tables_organization_entity_unique").on(table.organizationId, table.entityId),
    check("data_tables_row_count_check", sql`${table.rowCount} BETWEEN 0 AND 10000`),
    // The primary column belongs to this table.
    foreignKey({
      name: "data_tables_primary_column_fk",
      columns: [table.organizationId, table.entityId, table.primaryColumnId],
      foreignColumns: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
    }),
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

/**
 * Record cells: each row references records structurally, like actor cells. A cell is structure,
 * so these references are not also written to `entity_links`.
 */
export const tableRowReferences = pgTable(
  "table_row_references",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    tableEntityId: uuid("table_entity_id").notNull(),
    rowEntityId: uuid("row_entity_id").notNull(),
    columnId: uuid("column_id").notNull(),
    referencedEntityId: uuid("referenced_entity_id").notNull(),
    /** The record's place in the cell, from 0. */
    position: integer("position").notNull(),
  },
  (table) => [
    unique("table_row_references_cell_entity_unique").on(
      table.organizationId,
      table.rowEntityId,
      table.columnId,
      table.referencedEntityId,
    ),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId, table.rowEntityId],
      foreignColumns: [tableRows.organizationId, tableRows.tableEntityId, tableRows.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.tableEntityId, table.columnId],
      foreignColumns: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
    }).onDelete("cascade"),
    // A purged record leaves the cells that referenced it.
    foreignKey({
      columns: [table.organizationId, table.referencedEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    check("table_row_references_position_check", sql`${table.position} >= 0`),
    // The rows that reference a record (the referenced_by_row structure edge).
    index("table_row_references_referenced_idx").on(table.organizationId, table.referencedEntityId),
  ],
);
