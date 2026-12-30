import type { ReadWriteLevel } from "@substrate/contracts/access/levels";
import { libraryRecordTypes } from "@substrate/contracts/files/library";

import { actors } from "../actors/schema";
import { idColumn } from "../ids";
import { organization } from "../organizations/schema";
import { permissionLevel } from "../permissions/level";
import { trigramKey } from "../search/indexing";
import { entityType } from "./type";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  index,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";

/**
 * One row for every record. Besides identity and access, it holds the record header that every
 * type shares: its title, archive state, creator, origin turn and responsible actor.
 */
export const entities = pgTable(
  "entities",
  {
    entityId: idColumn("entity_id"),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    entityType: entityType("entity_type").notNull(),
    accessEntityId: uuid("access_entity_id").notNull(),
    accessVersion: integer("access_version").default(0).notNull(),
    /** Null means no workspace baseline. Children use the root's level. */
    workspaceLevel: permissionLevel("workspace_level").$type<ReadWriteLevel>(),
    /** The record's label. Each type's input validation sets its own length rule. */
    title: text("title").default("").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** Null when the archive predates this column and no activity names who archived it. */
    archivedByActorEntityId: uuid("archived_by_actor_entity_id"),
    /** Null for actors and for records whose creator is unknown. */
    createdByActorEntityId: uuid("created_by_actor_entity_id"),
    /** The agent turn that created the record. Core does not reference agent work. */
    originTurnId: uuid("origin_turn_id"),
    /** The actor responsible for the record, such as a task's assignee. */
    responsibleActorEntityId: uuid("responsible_actor_entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  // The return type is written out because `actors` also references `entities`.
  (table): PgTableExtraConfigValue[] => [
    check(
      "entities_project_workspace_level",
      sql`${table.workspaceLevel} IS NULL OR
      (${table.entityType}::text IN ('project', 'table', 'file', 'file_folder', 'interface')
       AND ${table.accessEntityId} = ${table.entityId}
       AND ${table.workspaceLevel} IN ('view', 'edit'))`,
    ),
    unique("entities_organization_entity_unique").on(table.organizationId, table.entityId),
    unique("entities_organization_entity_type_unique").on(
      table.organizationId,
      table.entityId,
      table.entityType,
    ),
    unique("entities_organization_entity_access_unique").on(
      table.organizationId,
      table.entityId,
      table.accessEntityId,
    ),
    foreignKey({
      columns: [table.organizationId, table.accessEntityId],
      foreignColumns: [table.organizationId, table.entityId],
    }),
    foreignKey({
      name: "entities_archived_by_fk",
      columns: [table.organizationId, table.archivedByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      name: "entities_created_by_fk",
      columns: [table.organizationId, table.createdByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      name: "entities_responsible_fk",
      columns: [table.organizationId, table.responsibleActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check("entities_title_check", sql`length(${table.title}) <= 500`),
    uniqueIndex("entities_label_title_unique")
      .on(table.organizationId, sql`lower(${table.title})`)
      .where(sql`${table.entityType} = 'label' AND ${table.deletedAt} IS NULL`),
    check(
      "entities_archive_check",
      sql`${table.archivedByActorEntityId} IS NULL OR ${table.archivedAt} IS NOT NULL`,
    ),
    // The type lets a typed access check reach a granted container without its records.
    index("entities_organization_access_idx").on(
      table.organizationId,
      table.accessEntityId,
      table.entityType,
    ),
    index("entities_title_trgm_idx").using("gin", sql`${trigramKey(table.title)} gin_trgm_ops`),
    // Owner turn views list the records each turn created.
    index("entities_origin_turn_idx")
      .on(table.originTurnId)
      .where(sql`${table.originTurnId} IS NOT NULL`),
    index("entities_responsible_idx")
      .on(table.organizationId, table.responsibleActorEntityId)
      .where(sql`${table.responsibleActorEntityId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    // The hourly prune finds deleted records without reading the live ones.
    index("entities_deleted_idx")
      .on(table.organizationId, table.entityId)
      .where(sql`${table.deletedAt} IS NOT NULL`),
    // A library page walks its live records in ID order and stops at the page, whatever else the
    // workspace holds. Without it the planner may read every library record and sort them.
    index("entities_library_idx")
      .on(table.organizationId, table.entityId)
      .where(
        sql`${table.entityType} IN (${sql.raw(libraryRecordTypes.map((type) => `'${type}'`).join(", "))}) AND ${table.deletedAt} IS NULL`,
      ),
    // The cross-project task list pages the newest changed tasks (a backward scan).
    index("entities_task_updated_idx")
      .on(table.organizationId, table.updatedAt, table.entityId)
      .where(sql`${table.entityType} = 'task'`),
  ],
);
