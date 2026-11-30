import {
  contextEntityTypes,
  contextTargetTypes,
  type ContextEntityType,
  type ContextTargetType,
} from "@substrate/contracts/context/input";

import { displayTitle } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { and, eq, inArray, sql } from "drizzle-orm";

type ContextTarget<T extends ContextTargetType> = {
  entityType: T;
  title: string;
  /** The container of a child record, such as a task's project or an interaction's contact. */
  location: string | null;
};

/** Every record a context view shows as related, including the meetings a reader can open. */
export function requireReadableTargetPage(ctx: RepositoryContext, entityIds: string[]) {
  return targetPage<ContextTargetType>(ctx, entityIds, contextTargetTypes);
}

/** requireReadableTargetPage without the failure: records the reader cannot open are left out. */
export function readableTargetsOf(ctx: RepositoryContext, entityIds: string[]) {
  return targetRows<ContextTargetType>(ctx, entityIds, contextTargetTypes);
}

/** Linkable records the reader can open. Records they cannot open are left out. */
export function contextTargetsOf(ctx: RepositoryContext, entityIds: string[]) {
  return targetRows<ContextEntityType>(ctx, entityIds, contextEntityTypes);
}

async function targetPage<T extends ContextTargetType>(
  ctx: RepositoryContext,
  entityIds: string[],
  types: readonly T[],
): Promise<Map<string, ContextTarget<T>>> {
  const rows = await targetRows(ctx, entityIds, types);
  if (rows.size !== new Set(entityIds).size) throw new AccessDeniedError();
  return rows;
}

async function targetRows<T extends ContextTargetType>(
  ctx: RepositoryContext,
  entityIds: string[],
  types: readonly T[],
): Promise<Map<string, ContextTarget<T>>> {
  const ids = [...new Set(entityIds)];
  if (!ids.length) return new Map<string, ContextTarget<T>>();
  const rows = await ctx.db
    .select({
      id: entities.entityId,
      entityType: sql<T>`${entities.entityType}`,
      title: displayTitle(),
      location: sql<
        string | null
      >`CASE WHEN ${entities.accessEntityId} <> ${entities.entityId} THEN ${entities.accessEntityId} END`,
    })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        inArray(entities.entityId, ids),
        inArray(entities.entityType, types),
        ctx.readable(entities.entityId),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}
