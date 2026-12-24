import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { searchDocument } from "../../core/search/indexing";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";

function columns() {
  return {
    ...entityIdentity("project"),
    description: text("description").default("").notNull(),
    image: text("image"),
    taskLabels: jsonb("task_labels").$type<ProjectLabel[]>().default([]).notNull(),
    taskConfiguration:
      jsonb("task_configuration").$type<
        Pick<ProjectTaskConfiguration, "layouts" | "layoutByVariant" | "positions">
      >(),
    taskConfigurationRevision: integer("task_configuration_revision").default(0).notNull(),
  };
}

export function workspaceProjects(organizationId: string) {
  return pgSchema(workspaceSchemaName({ organizationId })).table("projects", columns());
}

export const projects = pgTable("projects", columns(), (table) => [
  foreignKey({
    columns: [table.organizationId, table.entityId, table.entityType],
    foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
  }).onDelete("cascade"),
  unique("projects_organization_entity_unique").on(table.organizationId, table.entityId),
  check(
    "projects_image_check",
    sql`${table.image} IS NULL OR ${table.image} ~ ('^/api/v1/files/pictures/project-icon/' || ${table.entityId}::text || '[?]v=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`,
  ),
  index("projects_search_idx").using("gin", searchDocument(table.description)),
]);
