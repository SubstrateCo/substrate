import { contextTargetTypes } from "@substrate/contracts/context/input";

import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { and, eq, exists, inArray, type SQLWrapper } from "drizzle-orm";

/** Feed reads and attention counts must agree on which record types can be presented. */
export function visibleRecordTarget(ctx: RepositoryContext, entityId: SQLWrapper) {
  return and(
    ctx.readable(entityId),
    exists(
      ctx.db
        .select({ id: entities.entityId })
        .from(entities)
        .where(
          and(
            eq(entities.organizationId, ctx.scope.organizationId),
            eq(entities.entityId, entityId),
            inArray(entities.entityType, contextTargetTypes),
          ),
        ),
    ),
  )!;
}
