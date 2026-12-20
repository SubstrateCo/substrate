import { requireOpenAccess } from "../../../core/entities/archive";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import { objectExtensionReferences } from "../../../core/objects/extensions/schema";
import {
  extensionReference,
  extensionReferenceKind,
  type ExtensionColumn,
} from "../../../core/objects/extensions/types";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { dataTables, tableRows } from "../../tables/schema";
import { and, eq, inArray } from "drizzle-orm";

/** Actual domain membership, not an entity label or a caller-supplied table ID. */
export async function requireExtensionTargetMembership(
  ctx: RepositoryContext,
  cells: { field: ExtensionColumn; entityIds: string[] }[],
) {
  const constrained = cells.flatMap(({ field, entityIds }) => {
    const reference = extensionReference(field);
    return reference?.target.type === "table"
      ? [{ tableId: reference.target.tableId, entityIds }]
      : [];
  });
  const ids = [...new Set(constrained.flatMap((cell) => cell.entityIds))];
  if (!ids.length) return;
  const rows = await ctx.db
    .select({
      entityId: tableRows.entityId,
      tableId: tableRows.tableEntityId,
    })
    .from(tableRows)
    .where(
      and(eq(tableRows.organizationId, ctx.scope.organizationId), inArray(tableRows.entityId, ids)),
    );
  const membership = new Map(rows.map((row) => [row.entityId, row.tableId]));
  if (constrained.some((cell) => cell.entityIds.some((id) => membership.get(id) !== cell.tableId)))
    throw new ValidationError(
      "A referenced record does not belong to the configured target table.",
    );
}

/** Runs after the shared schema claim, so a concurrent cell write cannot bypass narrowing. */
export async function prepareExtensionReferenceRefresh(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  proposed: ExtensionColumn[],
) {
  const tableIds = [
    ...new Set(
      proposed.flatMap((field) => {
        const reference = extensionReference(field);
        return reference?.target.type === "table" ? [reference.target.tableId] : [];
      }),
    ),
  ];
  if (tableIds.length) {
    const accesses = await ctx.requireAccessAll(tableIds, "view", { type: "table" });
    for (const access of accesses) requireOpenAccess(access);
    const tables = await ctx.db
      .select({ entityId: dataTables.entityId })
      .from(dataTables)
      .where(
        and(
          eq(dataTables.organizationId, ctx.scope.organizationId),
          inArray(dataTables.entityId, tableIds),
        ),
      );
    if (tables.length !== tableIds.length)
      throw new ValidationError("An extension target table is unavailable.");
  }
  const changed = proposed.filter((field) => {
    const previous = schema.fields.find((item) => item.definition.id === field.id);
    return (
      previous && extensionReferenceKind(previous.definition) !== extensionReferenceKind(field)
    );
  });
  if (!changed.length) return [];
  const where = and(
    eq(objectExtensionReferences.organizationId, ctx.scope.organizationId),
    eq(objectExtensionReferences.objectKey, schema.objectKey),
    inArray(
      objectExtensionReferences.fieldId,
      changed.map((field) => field.id),
    ),
  );
  const rows = await ctx.db
    .select({
      organizationId: objectExtensionReferences.organizationId,
      objectKey: objectExtensionReferences.objectKey,
      entityId: objectExtensionReferences.entityId,
      fieldId: objectExtensionReferences.fieldId,
      referencedEntityId: objectExtensionReferences.referencedEntityId,
      position: objectExtensionReferences.position,
    })
    .from(objectExtensionReferences)
    .where(where);
  await requireExtensionTargetMembership(
    ctx,
    changed.map((field) => ({
      field,
      entityIds: rows
        .filter((row) => row.fieldId === field.id)
        .map((row) => row.referencedEntityId),
    })),
  );
  if (rows.length) await ctx.db.delete(objectExtensionReferences).where(where);
  return rows.map((row) => ({
    ...row,
    kind: extensionReferenceKind(changed.find((field) => field.id === row.fieldId)!),
  }));
}
