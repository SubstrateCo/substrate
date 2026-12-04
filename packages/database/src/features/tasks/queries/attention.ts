import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { projectHeader } from "../../projects/record";
import { liveTask } from "../access";
import { tasks } from "../tasks.schema";
import { and, asc, eq, isNull, lte, notInArray, type SQL } from "drizzle-orm";

/** The viewer's open tasks in readable projects, soonest due first and undated last. */
async function openAssignedTasks(ctx: RepositoryContext, limit: number, condition?: SQL) {
  const rows = await ctx.db
    .select({
      entityId: tasks.entityId,
      title: entities.title,
      projectEntityId: tasks.projectEntityId,
      projectName: projectHeader.title,
      status: tasks.status,
      priority: tasks.priority,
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
        condition,
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

export function tasksNeedingAttention(ctx: RepositoryContext, today: string) {
  return openAssignedTasks(ctx, 50, lte(tasks.dueDate, today));
}

export function assignedTasks(ctx: RepositoryContext) {
  return openAssignedTasks(ctx, 100);
}
