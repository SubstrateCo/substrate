import { entities } from "../../../core/entities/schema";
import { fieldActive } from "../../../core/objects/availability";
import { objectProjection } from "../../../core/objects/projection";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { projectHeader } from "../../projects/record";
import { liveTask } from "../access";
import { taskObject, taskScalars } from "../object";
import { workspaceTasks } from "../tasks.schema";
import { and, asc, eq, isNull, lte, notInArray, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/** The viewer's open tasks in readable projects. */
function openAssigned<T extends SelectedFields>(
  ctx: RepositoryContext,
  fields: T,
  condition?: SQL,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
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
        liveTask(tasks),
        readableJoinedEntity(ctx.scope, projectHeader, projectHeader, "view", ["project"]),
        notInArray(tasks.status, ["completed", "canceled"]),
        condition,
      ),
    );
}

/** The viewer's open tasks due by `today`, while the tasks app is on: Focus's due tasks. */
function dueTasks<T extends SelectedFields>(
  ctx: RepositoryContext,
  today: SQL | string,
  fields: T,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  return openAssigned(
    ctx,
    fields,
    and(
      fieldActive(ctx.scope.organizationId, "task", "dueDate"),
      lte(tasks.dueDate, today),
      appEnabledCondition(ctx.scope.organizationId, "tasks"),
    ),
  );
}

function taskRow(organizationId: string) {
  const tasks = workspaceTasks(organizationId);
  const { priority, dueDate } = taskScalars(organizationId);
  return {
    entityId: tasks.entityId,
    projectEntityId: tasks.projectEntityId,
    projectName: projectHeader.title,
    ...objectProjection(taskObject(organizationId, entities), ["title", "status"]),
    priority,
    dueDate,
  };
}

/** The viewer's open tasks in readable projects, soonest due first and undated last. */
async function openAssignedTasks(ctx: RepositoryContext, limit: number, condition?: SQL) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const fields = taskRow(ctx.scope.organizationId);
  const rows = await openAssigned(ctx, fields, condition)
    .orderBy(asc(fields.dueDate), asc(tasks.entityId))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** The viewer's tasks due by `today`, soonest due first. */
export function listDueTasks(ctx: RepositoryContext, today: SQL, limit: number) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  return dueTasks(ctx, today, taskRow(ctx.scope.organizationId))
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(limit);
}

export function assignedTasks(ctx: RepositoryContext) {
  return openAssignedTasks(ctx, 100);
}
