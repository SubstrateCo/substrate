import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "@substrate/contracts/records";

import { displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export type ResponsibleOptions = { entityType?: EntityType; after?: string; limit?: number };

/** One independently paged group per responsible type, for the authenticated actor. */
export async function responsibleRecords(ctx: RepositoryContext, input: ResponsibleOptions = {}) {
  if (input.after && !input.entityType)
    throw new ValidationError("Name entityType when passing after to page its group.");
  const types = entityTypes.filter((type) => {
    const record: RecordType = recordTypes[type];
    return record.responsible && (!input.entityType || input.entityType === type);
  });
  const container = alias(entities, "responsible_container");
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  return {
    groups: await Promise.all(
      types.map(async (entityType) => {
        const rows = await ctx.db
          .select({
            entityId: entities.entityId,
            title: displayTitle(),
            location: sql<
              string | null
            >`CASE WHEN ${entities.accessEntityId} <> ${entities.entityId}
          THEN ${entities.accessEntityId} END`,
          })
          .from(entities)
          .innerJoin(
            container,
            and(
              eq(container.organizationId, entities.organizationId),
              eq(container.entityId, entities.accessEntityId),
            ),
          )
          .where(
            and(
              eq(entities.organizationId, ctx.scope.organizationId),
              eq(entities.entityType, entityType),
              eq(entities.responsibleActorEntityId, ctx.scope.actorEntityId),
              isNull(entities.archivedAt),
              isNull(entities.deletedAt),
              isNull(container.archivedAt),
              isNull(container.deletedAt),
              ctx.readable(entities.entityId),
              input.after ? gt(entities.entityId, input.after) : undefined,
            ),
          )
          .orderBy(asc(entities.entityId))
          .limit(limit + 1);
        const items = rows.slice(0, limit);
        return {
          entityType,
          items,
          nextCursor: rows.length > limit ? items.at(-1)!.entityId : null,
        };
      }),
    ),
  };
}
