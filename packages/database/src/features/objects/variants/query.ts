import { entityCursor, pageSize, type RepositoryContext } from "../../../core/repository-context";
import { ConflictError, ValidationError } from "../../../errors";
import { readVariantCatalog, type VariantScope } from "./catalog";
import { objectVariantRecords } from "./schema";
import { and, asc, eq, gt } from "drizzle-orm";

/** Server-only ID lookup. Domain readers remain responsible for loading record content. */
export async function queryVariantRecordIds(
  ctx: RepositoryContext,
  input: {
    scope: VariantScope;
    variantId: string;
    stateId?: string;
    expectedRevision?: number;
    afterEntityId?: string;
    limit?: number;
  },
) {
  const limit = pageSize(input.limit);
  const after = entityCursor(input.afterEntityId);
  const stored = await readVariantCatalog(ctx, input.scope);
  if (
    input.expectedRevision !== undefined &&
    (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0)
  )
    throw new ValidationError("Invalid variant catalog revision.");
  if (input.expectedRevision !== undefined && input.expectedRevision !== (stored?.revision ?? 0))
    throw new ConflictError("The variant catalog changed. Reload it and try again.");
  const variant = stored?.catalog.variants.find((item) => item.id === input.variantId);
  if (!stored || !variant || variant.retired)
    throw new ValidationError("The variant is unavailable.");
  if (input.stateId !== undefined) {
    const lifecycle = stored.catalog.lifecycles.find((item) => item.id === variant.lifecycleId);
    if (!lifecycle?.states.some((state) => state.id === input.stateId))
      throw new ValidationError("The variant state is unavailable.");
  }
  const rows = await ctx.db
    .select({ entityId: objectVariantRecords.entityId })
    .from(objectVariantRecords)
    .where(
      and(
        eq(objectVariantRecords.organizationId, ctx.scope.organizationId),
        eq(objectVariantRecords.objectKey, input.scope.objectKey),
        eq(objectVariantRecords.scopeId, input.scope.scopeId),
        eq(objectVariantRecords.variantId, input.variantId),
        input.stateId === undefined ? undefined : eq(objectVariantRecords.stateId, input.stateId),
        ctx.readable(objectVariantRecords.entityId, "view", input.scope.objectKey),
        after ? gt(objectVariantRecords.entityId, after) : undefined,
      ),
    )
    .orderBy(asc(objectVariantRecords.entityId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    revision: stored.revision,
    entityIds: page.map((row) => row.entityId),
    afterEntityId: rows.length > limit ? page.at(-1)!.entityId : null,
  };
}
