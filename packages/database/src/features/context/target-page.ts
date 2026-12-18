import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";

import { displayTitle } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { and, eq, inArray, sql } from "drizzle-orm";

type ContextTarget = {
  entityType: ContextEntityType;
  title: string;
  /** The container of a child record, such as a task's project or a row's table. */
  location: string | null;
};

/** Context records the reader can open. Records they cannot open are left out. */
export async function contextTargetsOf(
  ctx: RepositoryContext,
  entityIds: string[],
): Promise<Map<string, ContextTarget>> {
  const ids = [...new Set(entityIds)];
  if (!ids.length) return new Map<string, ContextTarget>();
  const rows = await ctx.db
    .select({
      id: entities.entityId,
      entityType: sql<ContextEntityType>`${entities.entityType}`,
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
        inArray(entities.entityType, contextEntityTypes),
        ctx.readable(entities.entityId),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}
