import { archiveLevels, deleteLevels } from "@substrate/contracts/access/capabilities";
import { realtimeKeys } from "@substrate/contracts/realtime";

import {
  requireOpenAccess,
  requireUnarchived,
  requireUnarchivedId,
  setArchived,
} from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { applicationEvents } from "../../events";
import { objectVariantCatalogs, objectVariantRecords } from "../../objects/variants/schema";
import { archivedProjectMessage } from "../../projects/archive";
import { workHint } from "../../realtime/routing";
import { archivedTaskMessage, liveTask } from "../access";
import { nativeTaskSelection, releaseNativeTaskVariants } from "../configuration";
import { taskScalars } from "../object";
import { taskHeader, taskHeaderOn } from "../record";
import { workspaceTasks } from "../tasks.schema";
import { and, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

async function taskSubtree(
  ctx: RepositoryContext,
  projectId: string,
  taskId: string,
  checkVariants = false,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  return ctx.db.execute<{ entityId: string; hasVariant: boolean }>(sql`
    WITH RECURSIVE subtree AS (
      SELECT entity_id FROM ${tasks}
      WHERE organization_id = ${ctx.scope.organizationId} AND project_entity_id = ${projectId}
        AND entity_id = ${taskId}
      UNION
      SELECT child.entity_id FROM ${tasks} child
      JOIN subtree parent ON child.parent_task_entity_id = parent.entity_id
      WHERE child.organization_id = ${ctx.scope.organizationId} AND child.project_entity_id = ${projectId}
    ) SELECT entity_id AS "entityId", ${
      checkVariants
        ? sql`EXISTS (
      SELECT 1 FROM ${objectVariantRecords} membership
      WHERE membership.organization_id = ${ctx.scope.organizationId}
        AND membership.entity_id = subtree.entity_id
        AND membership.object_key = 'task'
    ) OR EXISTS (
      SELECT 1 FROM ${objectVariantCatalogs} configured
      WHERE configured.organization_id = ${ctx.scope.organizationId}
        AND configured.object_key = 'task' AND configured.scope_id = ${projectId}
        AND configured.catalog->'variants' @> jsonb_build_array(jsonb_build_object(
          'id', ${nativeTaskSelection(projectId, "not_started").variantId}::text
        ))
    )`
        : sql`false`
    } AS "hasVariant" FROM subtree
  `);
}

export function taskLifecycle(context: RepositoryContext) {
  const tasks = workspaceTasks(context.scope.organizationId);
  const { scope } = context;
  async function requireTask(ctx: RepositoryContext, taskId: string, projectId: string) {
    const [task] = await ctx.db
      .select({
        projectEntityId: tasks.projectEntityId,
        parentTaskEntityId: tasks.parentTaskEntityId,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, scope.organizationId),
          eq(tasks.entityId, taskId),
          eq(tasks.projectEntityId, projectId),
          liveTask(tasks),
        ),
      );
    if (!task) throw new AccessDeniedError();
    return task;
  }
  return {
    /**
     * Archives or restores one task; its subtasks keep their state. Needs edit access on the
     * task and an unarchived project.
     */
    async setArchived(taskId: string, archived: boolean, expectedProjectEntityId?: string) {
      return context.transaction(async (ctx) => {
        // A live task's container is its project: the task row's key to its entity says so.
        const access = await ctx.requireAccess(taskId, archiveLevels.task, { type: "task" });
        const projectId = access.entity.accessEntityId;
        if (expectedProjectEntityId && projectId !== expectedProjectEntityId)
          throw new AccessDeniedError();
        requireUnarchived(access.container, archivedProjectMessage);
        if (!(await setArchived(ctx, access, archived))) return;
        await recordActivity(
          ctx,
          { entityId: taskId, action: archived ? "archived" : "restored" },
          access,
        );
        ctx.effects.hint(workHint(scope.organizationId, projectId, [taskId]));
        ctx.effects.hint(workHint(scope.organizationId, projectId, [taskId], "context"));
      });
    },
    async delete(taskId: string, projectId: string) {
      return context.transaction(async (ctx) => {
        const tx = ctx.db;
        const project = await ctx.requireStructuralAccess(projectId, deleteLevels.task);
        await requireTask(ctx, taskId, projectId);
        requireOpenAccess(project);
        const subtree = await taskSubtree(ctx, projectId, taskId);
        ctx.effects.hint({
          audience: realtimeKeys.entity(scope.organizationId, projectId),
          domain: "access",
        });
        ctx.effects.hint(workHint(scope.organizationId, projectId));
        const deleted = await tx
          .update(entities)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              inArray(
                entities.entityId,
                subtree.map((task) => task.entityId),
              ),
              isNull(entities.deletedAt),
            ),
          )
          .returning({ entityId: entities.entityId });
        if (deleted.length)
          await applicationEvents.emit("task.deleted", {
            context: ctx,
            projectId,
            taskIds: deleted.map((row) => row.entityId),
          });
      });
    },
    async move(
      taskId: string,
      projectId: string,
      destinationProjectId: string,
      parentTaskId: string | null,
    ) {
      return context.transaction(async (ctx) => {
        const tx = ctx.db;
        const projectIds = [projectId, destinationProjectId];
        const projects = await ctx.requireStructuralAccessAll(projectIds, "edit", {
          type: "project",
        });
        const task = await requireTask(ctx, taskId, projectId);
        for (const project of projects) requireOpenAccess(project);
        await requireUnarchivedId(ctx, taskId, archivedTaskMessage);
        const subtree = await taskSubtree(
          ctx,
          projectId,
          taskId,
          projectId !== destinationProjectId,
        );
        const ids = subtree.map((row) => row.entityId);
        if (
          projectId !== destinationProjectId &&
          subtree.some((row) => row.hasVariant) &&
          !(await releaseNativeTaskVariants(ctx, projectId, destinationProjectId, ids))
        )
          throw new ValidationError(
            "Remap task variants before moving this task or its subtasks to another project.",
          );
        if (parentTaskId) {
          if (ids.includes(parentTaskId))
            throw new ValidationError(
              "A task cannot be its own parent or a child of its subtasks.",
            );
          const [parent] = await tx
            .select()
            .from(tasks)
            .where(
              and(
                eq(tasks.organizationId, scope.organizationId),
                eq(tasks.entityId, parentTaskId),
                eq(tasks.projectEntityId, destinationProjectId),
                liveTask(tasks),
              ),
            );
          if (!parent) throw new ValidationError("Select a parent in the destination project.");
          await requireUnarchivedId(ctx, parentTaskId, "Restore the parent task first.");
        }
        let updated: typeof tasks.$inferSelect | undefined;
        if (projectId !== destinationProjectId) {
          const live = await tx
            .select({ assignee: taskHeader.responsibleActorEntityId })
            .from(tasks)
            .innerJoin(taskHeader, taskHeaderOn(tasks))
            .where(
              and(
                eq(tasks.organizationId, scope.organizationId),
                inArray(tasks.entityId, ids),
                liveTask(tasks),
              ),
            );
          await requireMovingAssignees(
            ctx,
            destinationProjectId,
            live.map((row) => row.assignee),
          );
          const scalars = taskScalars(scope.organizationId, alias(tasks, "moved_tasks"));
          const moved = await tx.execute<typeof tasks.$inferSelect>(sql`
            WITH moved_entities AS (
              UPDATE ${entities} SET access_entity_id = ${destinationProjectId}, updated_at = now()
              WHERE organization_id = ${scope.organizationId} AND entity_id IN ${ids}
              RETURNING entity_id
            ), moved_tasks AS (
            UPDATE ${tasks} SET project_entity_id = ${destinationProjectId},
              label_ids = '{}'::uuid[],
              parent_task_entity_id = CASE WHEN entity_id = ${taskId} THEN ${parentTaskId}::uuid ELSE parent_task_entity_id END
            WHERE organization_id = ${scope.organizationId} AND entity_id IN (SELECT entity_id FROM moved_entities)
            RETURNING *
            )
            SELECT ${sql.join(
              Object.entries(getTableColumns(tasks)).map(([key, column]) => {
                const value =
                  key === "priority" || key === "dueDate" || key === "description"
                    ? scalars[key]
                    : sql.identifier(column.name);
                return sql`${value} AS ${sql.identifier(key)}`;
              }),
              sql`, `,
            )}
            FROM moved_tasks WHERE entity_id = ${taskId}
          `);
          updated = moved[0];
        } else {
          [updated] = await tx
            .update(tasks)
            .set({ parentTaskEntityId: parentTaskId })
            .where(and(eq(tasks.organizationId, scope.organizationId), eq(tasks.entityId, taskId)))
            .returning({ ...getTableColumns(tasks), ...taskScalars(scope.organizationId) });
          await ctx.touch(taskId);
        }
        if (!updated) throw new ConflictError("This record changed. Try again.");
        if (projectId !== destinationProjectId)
          for (const project of projectIds)
            ctx.effects.hint({
              audience: realtimeKeys.entity(scope.organizationId, project),
              domain: "access",
            });
        if (
          task.projectEntityId !== destinationProjectId ||
          task.parentTaskEntityId !== parentTaskId
        )
          await recordActivity(
            ctx,
            {
              entityId: taskId,
              action: projectId === destinationProjectId ? "parent_changed" : "project_changed",
            },
            { entityId: taskId, entityType: "task", accessEntityId: destinationProjectId },
          );
        return updated;
      });
    },
  };
}
import { requireMovingAssignees } from "./assignment";
