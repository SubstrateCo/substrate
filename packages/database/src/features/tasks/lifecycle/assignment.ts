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
import { AccessDeniedError, ValidationError } from "../../../errors";
import { liveTask } from "../access";
import { taskHeader, taskHeaderOn } from "../record";
import { workspaceTasks } from "../tasks.schema";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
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
            { organizationId: ctx.scope.organizationId, actorEntityId: actors.entityId },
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

export async function requireUnassignedProjectActor(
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
  const [assigned] = await db
    .select({ id: tasks.entityId })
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
    )
    .limit(1);
  if (assigned)
    throw new ValidationError(
      "Reassign or unassign this person’s and their agents’ tasks before removing project access.",
    );
}
