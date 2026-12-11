import { taskStatusValues, type TaskPriority } from "@substrate/contracts/tasks";

import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { searchDocument } from "../../core/search/indexing";
import { projects } from "../projects/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const tasks = pgTable(
  "tasks",
  {
    ...entityIdentity("task"),
    projectEntityId: uuid("project_entity_id").notNull(),
    parentTaskEntityId: uuid("parent_task_entity_id"),
    description: text("description").default("").notNull(),
    status: text("status", { enum: taskStatusValues }).default("not_started").notNull(),
    priority: text("priority").$type<TaskPriority>().default("none").notNull(),
    dueDate: date("due_date"),
    labelIds: uuid("label_ids").array().default([]).notNull(),
    /** Keeps a lost source thread unavailable instead of opening a second conversation. */
    sourceThreadDiscussion: boolean("source_thread_discussion").default(false).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("tasks_organization_entity_unique").on(table.organizationId, table.entityId),
    unique("tasks_project_entity_unique").on(
      table.organizationId,
      table.projectEntityId,
      table.entityId,
    ),
    foreignKey({
      columns: [table.organizationId, table.projectEntityId],
      foreignColumns: [projects.organizationId, projects.entityId],
    }),
    foreignKey({
      columns: [table.organizationId, table.entityId, table.projectEntityId],
      foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
    }),
    foreignKey({
      columns: [table.organizationId, table.projectEntityId, table.parentTaskEntityId],
      foreignColumns: [table.organizationId, table.projectEntityId, table.entityId],
    }),
    check("tasks_parent_check", sql`${table.entityId} <> ${table.parentTaskEntityId}`),
    index("tasks_search_idx").using("gin", searchDocument(table.description)),
    index("tasks_parent_idx")
      .on(table.organizationId, table.parentTaskEntityId)
      .where(sql`${table.parentTaskEntityId} IS NOT NULL`),
  ],
);
