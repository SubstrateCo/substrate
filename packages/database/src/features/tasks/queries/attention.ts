import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { projectHeader } from "../../projects/record";
import { liveTask } from "../access";
import { tasks } from "../tasks.schema";
import { and, asc, eq, isNull, lte, notInArray } from "drizzle-orm";

export async function tasksNeedingAttention(ctx: RepositoryContext, today: string) {
  const rows = await ctx.db
    .select({
      entityId: tasks.entityId,
      title: entities.title,
      projectEntityId: tasks.projectEntityId,
      projectName: projectHeader.title,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .innerJoin(entities, eq(entities.entityId, tasks.entityId))
    .innerJoin(projectHeader, eq(projectHeader.entityId, tasks.projectEntityId))
    .where(
      and(
        eq(tasks.organizationId, ctx.scope.organizationId),
        eq(entities.responsibleActorEntityId, ctx.scope.actorEntityId),
        isNull(entities.archivedAt),
        isNull(projectHeader.archivedAt),
        liveTask(),
        ctx.readable(projectHeader.entityId, "view", "project"),
        notInArray(tasks.status, ["completed", "canceled"]),
        lte(tasks.dueDate, today),
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(51);
  return { items: rows.slice(0, 50), hasMore: rows.length > 50 };
}
