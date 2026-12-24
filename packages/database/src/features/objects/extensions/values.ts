import { isScalarField, type RowValues } from "@substrate/contracts/objects/fields";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { workspaceContacts } from "../../../core/contacts/workspace";
import { requireOpenAccess } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import { objectExtensionValues } from "../../../core/objects/extensions/schema";
import { workspaceAssignments, workspaceValues } from "../../../core/objects/storage/fields";
import {
  isWorkspaceObject,
  type WorkspaceObject,
} from "../../../core/objects/storage/migrations/plan";
import type { RepositoryContext } from "../../../core/repository-context";
import { ConflictError } from "../../../errors";
import { workspaceProjects } from "../../projects/schema";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { and, eq, sql } from "drizzle-orm";

function workspaceTable(organizationId: string, key: WorkspaceObject) {
  switch (key) {
    case "task":
      return workspaceTasks(organizationId);
    case "project":
      return workspaceProjects(organizationId);
    case "contact":
      return workspaceContacts(organizationId).contacts;
    case "company":
      return workspaceContacts(organizationId).companies;
    case "contact_interaction":
      return workspaceContacts(organizationId).contactInteractions;
  }
}

function scalarFields(schema: ExtensionSchema, ids?: readonly string[]) {
  return schema.fields
    .map(({ definition }) => definition)
    .filter((field) => isScalarField(field) && (!ids || ids.includes(field.id)));
}

export function extensionSource(schema: ExtensionSchema, ids?: readonly string[]) {
  const { organizationId, objectKey } = schema;
  const fields = scalarFields(schema, ids);
  if (isWorkspaceObject(objectKey)) {
    const table = workspaceTable(organizationId, objectKey);
    return {
      table,
      version: sql<number>`${table}.extension_version`,
      values: workspaceValues(organizationId, objectKey, fields),
      on: and(
        eq(table.organizationId, entities.organizationId),
        eq(table.entityId, entities.entityId),
      ),
    };
  }
  const table = objectExtensionValues;
  return {
    table,
    version: table.version,
    values: ids
      ? sql<RowValues>`jsonb_strip_nulls(jsonb_build_object(${sql.join(
          fields.flatMap(({ id }) => [sql`${id}::text`, sql`${table.values}->${id}`]),
          sql`, `,
        )}))`
      : table.values,
    on: and(
      eq(table.organizationId, entities.organizationId),
      eq(table.entityId, entities.entityId),
      eq(table.objectKey, objectKey),
    ),
  };
}

/** Trusted composition: callers authorize the entity and scope the schema before reading. */
export async function storedExtensionValues(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  ids?: readonly string[],
) {
  const { table, version, values } = extensionSource(schema, ids);
  const [row] = await ctx.db
    .select({
      entityId: table.entityId,
      version,
      values,
      status: schema.objectKey === "task" ? sql<TaskStatus>`"tasks"."status"` : sql<null>`null`,
    })
    .from(table)
    .where(
      and(
        eq(table.organizationId, ctx.scope.organizationId),
        eq(table.entityId, entityId),
        table === objectExtensionValues
          ? eq(objectExtensionValues.objectKey, schema.objectKey)
          : undefined,
      ),
    );
  return row;
}

export async function requireExtensionSource(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  scopeId: string,
) {
  const access = await ctx.requireAccess(entityId, "edit", { type: schema.objectKey });
  if (access.entity.accessEntityId !== scopeId)
    throw new ConflictError("The record moved. Reload it and try again.");
  requireOpenAccess(access);
  return access.entity;
}

export async function saveExtensionValues(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  current: { version: number; values: RowValues } | undefined,
  values: RowValues,
  changedFields: readonly string[],
) {
  const { organizationId } = ctx.scope;
  const { objectKey } = schema;
  const expected = current?.version ?? 0;
  if (!changedFields.length) return expected;
  const version = expected + 1;
  if (isWorkspaceObject(objectKey)) {
    const table = workspaceTable(organizationId, objectKey);
    // Leave retained columns from earlier project memberships untouched.
    const fields = scalarFields(schema, changedFields);
    const assignments = fields.length ? sql`${workspaceAssignments(fields, values)}, ` : sql``;
    const [updated] = await ctx.db.execute(sql`UPDATE ${table}
      SET ${assignments}extension_version = ${version}
      WHERE organization_id = ${organizationId} AND entity_id = ${entityId}
        AND extension_version = ${expected}
      RETURNING entity_id`);
    if (!updated) throw new ConflictError("The extension values changed. Try again.");
    return version;
  }
  const scalar = { ...current?.values };
  for (const field of scalarFields(schema, changedFields)) {
    if (Object.hasOwn(values, field.id)) scalar[field.id] = values[field.id]!;
    else delete scalar[field.id];
  }
  const table = objectExtensionValues;
  const [written] = current
    ? await ctx.db
        .update(table)
        .set({ values: scalar, version })
        .where(
          and(
            eq(table.organizationId, organizationId),
            eq(table.objectKey, objectKey),
            eq(table.entityId, entityId),
            eq(table.version, expected),
          ),
        )
        .returning({ version: table.version })
    : await ctx.db
        .insert(table)
        .values({ organizationId, objectKey, entityId, values: scalar, version })
        .onConflictDoNothing()
        .returning({ version: table.version });
  if (!written) throw new ConflictError("The extension values changed. Try again.");
  return version;
}
