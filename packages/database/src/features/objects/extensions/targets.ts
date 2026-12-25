import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import { objectExtensionReferences } from "../../../core/objects/extensions/schema";
import {
  extensionReference,
  extensionReferenceKind,
  type ExtensionColumn,
} from "../../../core/objects/extensions/types";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { and, eq, inArray } from "drizzle-orm";

export function requireSupportedTargets(fields: readonly ExtensionColumn[]) {
  if (fields.some((field) => extensionReference(field)?.target.type === "table"))
    throw new ValidationError("Table reference targets are not supported.");
}

/** Runs after the shared schema claim, so a concurrent cell write cannot bypass narrowing. */
export async function prepareExtensionReferenceRefresh(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  proposed: ExtensionColumn[],
) {
  requireSupportedTargets(proposed);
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
  if (rows.length) await ctx.db.delete(objectExtensionReferences).where(where);
  return rows.map((row) => ({
    ...row,
    kind: extensionReferenceKind(changed.find((field) => field.id === row.fieldId)!),
  }));
}
