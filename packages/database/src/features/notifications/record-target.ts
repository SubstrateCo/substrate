import { contextTargetTypes } from "@substrate/contracts/context/input";
import { accessNotificationKinds } from "@substrate/contracts/notifications/alerts";

import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { notifications } from "./schema";
import { and, eq, exists, inArray, or, type SQLWrapper } from "drizzle-orm";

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

/** Access notices remain as safe placeholders after access is lost. Other record notices do not. */
export function visibleNotificationRecord(ctx: RepositoryContext) {
  return or(
    inArray(notifications.kind, accessNotificationKinds),
    visibleRecordTarget(ctx, notifications.entityId),
  )!;
}
