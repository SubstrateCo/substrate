import {
  activeActorCondition,
  permissionActorEntityId,
  visibleActorCondition,
} from "../../../core/actors/access";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import { entityAccessLevel } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivities } from "../../activity/activity";
import { readAssignmentAlerts } from "../../notifications/effects";
import { liveTask } from "../access";
import { taskHeader, taskHeaderOn } from "../record";
import { workspaceTasks } from "../tasks.schema";
import { and, count, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export async function requireAssignee(
  ctx: RepositoryContext,
  projectEntityId: string,
  actorEntityId: string,
  currentAssigneeActorEntityId: string | null = null,
) {
  const [assignee] = await ctx.db
    .select({ entityId: actors.entityId })
    .from(actors)
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, actors.organizationId),
        eq(entities.entityId, actors.entityId),
      ),
    )
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.entityId, actorEntityId),
        actorEntityId === currentAssigneeActorEntityId
          ? undefined
          : or(
              eq(actors.type, "human"),
              sql`${permissionActorEntityId({ organizationId: ctx.scope.organizationId, actorEntityId: actors.entityId })} = ${permissionActorEntityId(ctx.scope)}`,
            ),
        activeActorCondition(),
        isNull(entities.deletedAt),
        actorEntityId === currentAssigneeActorEntityId
          ? undefined
          : visibleActorCondition(ctx.scope),
        isNotNull(
          entityAccessLevel(
            {
              organizationId: ctx.scope.organizationId,
              actorEntityId: actors.entityId,
              disabledApps: userAgents.disabledApps,
            },
            projectEntityId,
          ),
        ),
      ),
    );
  if (!assignee) throw new AccessDeniedError();
}

export async function requireMovingAssignees(
  ctx: RepositoryContext,
  projectEntityId: string,
  assignees: (string | null)[],
) {
  const assigned = [...new Set(assignees.filter((id) => id !== null))];
  const reachable = await ctx.actorsWithAccess(assigned, projectEntityId, "view");
  if (reachable.size !== assigned.length)
    throw new ValidationError(
      "Reassign or unassign tasks whose assignees cannot access the destination project.",
    );
}

function projectAssignments(
  ctx: RepositoryContext,
  projectEntityId: string,
  actorEntityId: string,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const { db, scope } = ctx;
  const target = alias(actors, "unassigned_target");
  const targetUserId = db
    .select({ userId: target.userId })
    .from(target)
    .where(
      and(eq(target.organizationId, scope.organizationId), eq(target.entityId, actorEntityId)),
    );
  return db
    .select({ id: tasks.entityId, archivedAt: taskHeader.archivedAt })
    .from(tasks)
    .innerJoin(taskHeader, taskHeaderOn(tasks))
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, tasks.organizationId),
        eq(actors.entityId, taskHeader.responsibleActorEntityId),
      ),
    )
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        eq(tasks.organizationId, scope.organizationId),
        eq(tasks.projectEntityId, projectEntityId),
        liveTask(tasks),
        or(eq(actors.entityId, actorEntityId), eq(userAgents.userId, sql`(${targetUserId})`)),
      ),
    );
}

export async function assignmentCounts(ctx: RepositoryContext, projectId: string, actorId: string) {
  const assigned = projectAssignments(ctx, projectId, actorId).as("assigned");
  const [row] = await ctx.db
    .select({
      assignedTasks: count(),
      archivedTasks: count(assigned.archivedAt),
    })
    .from(assigned);
  return row!;
}

/** The owner has claimed the project and the direct grant has been removed in this transaction. */
export async function resolveRevokedAssignments(
  ctx: RepositoryContext,
  projectId: string,
  actorId: string,
  expectedArchivedTasks: number | undefined,
) {
  const assigned = projectAssignments(ctx, projectId, actorId);
  if (expectedArchivedTasks === undefined) {
    if (!(await assigned.limit(1)).length) return;
    throw new ValidationError(
      "Reassign or unassign this person's and their agents' tasks before removing project access.",
    );
  }
  const rows = await assigned;
  // Archive and restore do not claim the project version. Check the reviewed count and
  // guard each batch against another transition while clearing only responsibility.
  const archived = rows.filter((row) => row.archivedAt);
  if (archived.length !== expectedArchivedTasks)
    throw new ConflictError("Archived assignments changed. Review access again.");
  for (let start = 0; start < rows.length; start += 250) {
    const batch = rows.slice(start, start + 250);
    const ids = batch.map((row) => row.id);
    const archivedIds = batch.filter((row) => row.archivedAt).map((row) => row.id);
    const cleared = await ctx.db
      .update(entities)
      .set({ responsibleActorEntityId: null, updatedAt: new Date() })
      .where(
        and(
          eq(entities.organizationId, ctx.scope.organizationId),
          eq(entities.accessEntityId, projectId),
          eq(entities.entityType, "task"),
          inArray(entities.entityId, ids),
          sql`(${entities.archivedAt} IS NOT NULL) = (${inArray(entities.entityId, archivedIds)})`,
          isNull(entities.deletedAt),
          isNotNull(entities.responsibleActorEntityId),
        ),
      )
      .returning({ id: entities.entityId });
    if (cleared.length !== ids.length)
      throw new ConflictError("Assignments changed. Review access again.");
    await recordActivities(
      ctx,
      ids.map((entityId) => ({ entityId, action: "assignee_changed" })),
      ids.map((entityId) => ({ entityId, entityType: "task", accessEntityId: projectId })),
    );
    await readAssignmentAlerts(ctx, ids, actorId);
  }
}
