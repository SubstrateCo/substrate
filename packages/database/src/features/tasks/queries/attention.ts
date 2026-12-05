import { entities } from "../../../core/entities/schema";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { projectHeader } from "../../projects/record";
import { liveTask } from "../access";
import { tasks } from "../tasks.schema";
import { and, asc, eq, isNull, lte, notInArray, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/** The viewer's open tasks in readable projects. */
function openAssigned<T extends SelectedFields>(
  ctx: RepositoryContext,
  fields: T,
  condition?: SQL,
) {
  return ctx.db
    .select({ ...fields, entityId: tasks.entityId })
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
    );
}

/** The viewer's open tasks due by `today`, while the tasks app is on: Focus's due tasks. */
export function dueTasks<T extends SelectedFields>(
  ctx: RepositoryContext,
  today: SQL | string,
  fields: T,
) {
  return openAssigned(
    ctx,
    fields,
    and(lte(tasks.dueDate, today), appEnabledCondition(ctx.scope.organizationId, "tasks")),
  );
}

const taskRow = {
  entityId: tasks.entityId,
  title: entities.title,
  projectEntityId: tasks.projectEntityId,
  projectName: projectHeader.title,
  status: tasks.status,
  priority: tasks.priority,
  dueDate: tasks.dueDate,
};

/** The viewer's open tasks in readable projects, soonest due first and undated last. */
async function openAssignedTasks(ctx: RepositoryContext, limit: number, condition?: SQL) {
  const rows = await openAssigned(ctx, taskRow, condition)
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** The viewer's tasks due by `today`, soonest due first. */
export function listDueTasks(ctx: RepositoryContext, today: SQL, limit: number) {
  return dueTasks(ctx, today, taskRow)
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(limit);
}

export function tasksNeedingAttention(ctx: RepositoryContext, today: string) {
  return openAssignedTasks(ctx, 50, lte(tasks.dueDate, today));
}

export function assignedTasks(ctx: RepositoryContext) {
  return openAssignedTasks(ctx, 100);
}
