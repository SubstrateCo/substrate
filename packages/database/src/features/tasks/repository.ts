import { taskStatusValues } from "@substrate/contracts/tasks";
import { taskActivityActionFields } from "@substrate/contracts/tasks/activity";
import type { TaskLinkRelation } from "@substrate/contracts/tasks/links";

import { requireOpenAccess, requireUnarchived } from "../../core/entities/archive";
import { fieldActive, requireActiveFields } from "../../core/objects/availability";
import { normalizeObjectPatch, prepareObjectPatch } from "../../core/objects/changes";
import {
  RepositoryContext,
  type Authorized,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities } from "../activity/activity";
import { applicationEvents } from "../events";
import { createAttachmentFiles } from "../files/library/attachment-files";
import { insertRecordAttachments } from "../files/metadata";
import { publishFiles } from "../files/publication";
import { prepareVariant } from "../objects/variants/records";
import { objectVariantCatalogs } from "../objects/variants/schema";
import { archivedProjectMessage, inArchivedProject } from "../projects/archive";
import { requireTaskLabels } from "../projects/labels";
import { archivedTaskMessage, claimProjectChange } from "./access";
import { nativeTaskSelection, nativeTaskStatus } from "./configuration";
import type { CreateTaskInput, TaskFields } from "./contracts";
import { ensureTaskDiscussion } from "./discussion";
import { prepareTaskThreadCompletion } from "./discussion-completion";
import { requireAssignee } from "./lifecycle/assignment";
import { taskChanges, taskObjectChanges, taskUpdateFields } from "./lifecycle/changes";
import { taskLifecycle } from "./lifecycle/lifecycle";
import { addTaskLink, linksOfTask, removeTaskLink } from "./links";
import { taskObject, taskProjection, taskScalars } from "./object";
import { assignedTasks } from "./queries/attention";
import { queryTasks } from "./queries/queries";
import { taskHeader, taskHeaderOn, type TaskRow } from "./record";
import { workspaceTasks } from "./tasks.schema";
import { and, eq, getTableColumns, sql } from "drizzle-orm";

const hasVariantCatalog = (
  organizationId: string,
  projectId: string | ReturnType<typeof workspaceTasks>["projectEntityId"],
) =>
  sql<boolean>`EXISTS (SELECT 1 FROM ${objectVariantCatalogs}
      WHERE ${objectVariantCatalogs.organizationId} = ${organizationId}
        AND ${objectVariantCatalogs.objectKey} = 'task'
        AND ${objectVariantCatalogs.scopeId} = ${projectId})`;

interface TaskWriteProbe {
  task: Authorized<TaskRow, "edit">;
  hasVariantCatalog?: boolean;
}

/** The task and write metadata stay separate so no probe flags enter record DTOs. */
export async function requireTaskWrite(
  ctx: RepositoryContext,
  entityId: string,
): Promise<TaskWriteProbe> {
  const row = await readTask(ctx, entityId, "edit", true);
  if (row.archived) throw new ValidationError(archivedProjectMessage);
  requireUnarchived(row, archivedTaskMessage);
  return {
    // SAFETY: readTask checked edit access on this task in the caller's write transaction.
    task: row.task as Authorized<TaskRow, "edit">,
    hasVariantCatalog: row.hasVariantCatalog,
  };
}

async function readTask(
  context: RepositoryContext,
  entityId: string,
  level: PermissionLevel,
  variantProbe = false,
) {
  const tasks = workspaceTasks(context.scope.organizationId);
  const { db, scope } = context;
  const [row] = await db
    .select({
      task: taskProjection(scope.organizationId),
      archived: sql<boolean>`${inArchivedProject(scope.organizationId, tasks.entityId)}`,
      archivedAt: taskHeader.archivedAt,
      hasVariantCatalog: variantProbe
        ? hasVariantCatalog(scope.organizationId, tasks.projectEntityId)
        : sql<boolean>`false`,
    })
    .from(tasks)
    .innerJoin(taskHeader, taskHeaderOn(tasks))
    .where(
      and(
        eq(tasks.organizationId, scope.organizationId),
        eq(tasks.entityId, entityId),
        context.readable(tasks.entityId, level, "task"),
      ),
    );
  if (!row) return context.deny(entityId, level, { type: "task" });
  return row;
}

function variantTaskStatus(category: string) {
  const status = taskStatusValues.find((value) => value === category);
  if (!status) throw new ValidationError("Select a standard task status category.");
  return status;
}

async function validate(
  ctx: RepositoryContext,
  projectEntityId: string,
  input: Partial<TaskFields>,
  currentAssigneeActorEntityId: string | null = null,
) {
  if (input.labelIds !== undefined) await requireTaskLabels(ctx, projectEntityId, input.labelIds);
  if (input.status !== undefined && !taskStatusValues.includes(input.status))
    throw new ValidationError("Select a standard task status.");
  if (
    input.assigneeActorEntityId !== undefined &&
    input.assigneeActorEntityId !== currentAssigneeActorEntityId
  )
    await claimProjectChange(ctx, projectEntityId);
  if (input.assigneeActorEntityId) {
    await requireAssignee(
      ctx,
      projectEntityId,
      input.assigneeActorEntityId,
      currentAssigneeActorEntityId,
    );
  }
}

function writableFields(organizationId: string, input: Partial<TaskFields>) {
  return and(
    ...(["description", "priority", "dueDate"] as const).map((id) =>
      input[id] === undefined ? undefined : fieldActive(organizationId, "task", id),
    ),
  );
}

export async function createTaskInProject(
  ctx: RepositoryContext,
  project: AuthorizedAccess<"edit">,
  input: CreateTaskInput,
): Promise<TaskRow> {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  if (project.entity.entityType !== "project" || project.entity.entityId !== input.projectEntityId)
    throw new AccessDeniedError();
  requireOpenAccess(project, archivedProjectMessage);
  const fields = normalizeObjectPatch(taskObject(ctx.scope.organizationId), {
    title: input.title,
    description: input.description,
    priority: input.priority,
    dueDate: input.dueDate,
  });
  await validate(ctx, input.projectEntityId, input);
  if (input.parentTaskEntityId) {
    if (!input.assigneeActorEntityId) await claimProjectChange(ctx, input.projectEntityId);
    const parent = await taskRepository(ctx).getWithArchiveState(input.parentTaskEntityId);
    if (parent.task.projectEntityId !== input.projectEntityId)
      throw new ValidationError("Subtasks must belong to their parent's project.");
    requireUnarchived(parent, "Restore the parent task first.");
  }
  const title = fields.title!;
  const assigneeActorEntityId = input.assigneeActorEntityId ?? null;
  const entity = await ctx.createChildEntity("task", project, {
    title,
    responsibleActorEntityId: assigneeActorEntityId,
  });
  const [inserted] = await ctx.db
    .insert(tasks)
    .values({
      organizationId: ctx.scope.organizationId,
      entityId: entity.entityId,
      projectEntityId: input.projectEntityId,
      parentTaskEntityId: input.parentTaskEntityId,
      description: fields.description ?? "",
      status: input.status ?? "not_started",
      priority: fields.priority ?? "none",
      dueDate: fields.dueDate,
      labelIds: input.labelIds,
    })
    .returning({
      ...getTableColumns(tasks),
      writable: writableFields(ctx.scope.organizationId, input) ?? sql`true`,
      hasVariantCatalog: hasVariantCatalog(ctx.scope.organizationId, input.projectEntityId),
    });
  const { hasVariantCatalog: configured, writable, ...row } = inserted!;
  if (!writable) throw new ConflictError("A task field was retired. Reload the task.");
  const nativeStatus =
    !configured && input.variant
      ? nativeTaskStatus(input.projectEntityId, row.status, input.variant)
      : undefined;
  const prepared =
    configured || input.variant !== undefined || input.variantExtensions !== undefined
      ? await prepareVariant(ctx, {
          scope: { objectKey: "task", scopeId: input.projectEntityId },
          entityId: entity.entityId,
          creating: true,
          write: configured ? input.variant : undefined,
          extensions: input.variantExtensions,
          category: input.status,
          allowUnrestrictedInitialState: true,
        })
      : undefined;
  const category = prepared?.category ?? nativeStatus;
  if (category) {
    if (input.status !== undefined && input.status !== category)
      throw new ValidationError("Task status must match the variant state category.");
    if (row.status !== category) {
      row.status = variantTaskStatus(category);
      await ctx.db
        .update(tasks)
        .set({ status: row.status })
        .where(
          and(
            eq(tasks.organizationId, ctx.scope.organizationId),
            eq(tasks.entityId, entity.entityId),
          ),
        );
    }
  }
  const task: TaskRow = { ...row, title, assigneeActorEntityId };
  await prepared?.save();
  await applicationEvents.emit("task.created", {
    context: ctx,
    after: task,
    variantChange: prepared?.change,
  });
  const fileIds = input.attachmentFileIds ?? [];
  if (fileIds.length) {
    await publishFiles(ctx, project, fileIds);
    await createAttachmentFiles(ctx, fileIds);
    await insertRecordAttachments(
      ctx.db,
      {
        organizationId: ctx.scope.organizationId,
        entityId: task.entityId,
        addedByActorEntityId: ctx.scope.actorEntityId,
      },
      fileIds,
    );
  }
  return task;
}

/** Uses an editable task read in the caller's current write transaction. */
export async function updateTaskFields(
  ctx: RepositoryContext,
  { task, hasVariantCatalog: configured }: TaskWriteProbe,
  input: Partial<TaskFields>,
): Promise<Authorized<TaskRow, "edit">> {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const { scope, db: tx } = ctx;
  const entityId = task.entityId;
  if (configured === false && input.variant) {
    const status = nativeTaskStatus(task.projectEntityId, task.status, input.variant);
    if (input.status !== undefined && input.status !== status)
      throw new ValidationError("Task status must match the variant state category.");
    input = { ...input, variant: undefined, status };
  }
  const prepared =
    configured !== false || input.variant !== undefined || input.variantExtensions !== undefined
      ? await prepareVariant(ctx, {
          scope: { objectKey: "task", scopeId: task.projectEntityId },
          entityId,
          creating: false,
          write: input.variant,
          extensions: input.variantExtensions,
          nativeSelection: nativeTaskSelection(task.projectEntityId, task.status),
          category: input.status,
        })
      : undefined;
  if (prepared?.category) {
    if (input.status !== undefined && input.status !== prepared.category)
      throw new ValidationError("Task status must match the variant state category.");
    input = { ...input, status: variantTaskStatus(prepared.category) };
  }
  const plan = prepareObjectPatch(
    taskObject(scope.organizationId),
    {
      title: task.title,
      description: task.description,
      priority: task.priority,
      dueDate: task.dueDate,
    },
    {
      title: input.title,
      description: input.description,
      priority: input.priority,
      dueDate: input.dueDate,
    },
  );
  input = { ...input, ...plan.normalized };
  await validate(ctx, task.projectEntityId, input, task.assigneeActorEntityId);
  const changes = taskChanges(task, input, plan.changes);
  if (!changes.length && !prepared?.change) {
    await requireActiveFields(ctx, "task", {
      priority: input.priority,
      description: input.description,
      dueDate: input.dueDate,
    });
    await prepared?.save();
    return task;
  }
  const completion = await prepareTaskThreadCompletion(ctx, task, input.status);
  const title = plan.normalized.title;
  const [row] = await tx
    .update(tasks)
    .set({
      description: input.description,
      status: input.status,
      priority: input.priority,
      dueDate: input.dueDate,
      labelIds: input.labelIds,
      // Keeps the update valid when only header fields change.
      projectEntityId: task.projectEntityId,
    })
    .where(
      and(
        eq(tasks.organizationId, scope.organizationId),
        eq(tasks.entityId, entityId),
        eq(tasks.projectEntityId, task.projectEntityId),
        writableFields(scope.organizationId, input),
      ),
    )
    .returning({ ...getTableColumns(tasks), ...taskScalars(scope.organizationId) });
  if (!row) throw new ConflictError("This record changed. Try again.");
  await ctx.updateHeader(
    entityId,
    // A full form can echo an unchanged assignee after another transaction revoked access.
    {
      title,
      responsibleActorEntityId: changes.includes("assignee_changed")
        ? input.assigneeActorEntityId
        : undefined,
    },
    changes.length === 1 && changes[0] === "status_changed" ? [] : undefined,
  );
  const updated = {
    ...task,
    ...row,
    title: title ?? task.title,
    assigneeActorEntityId:
      input.assigneeActorEntityId === undefined
        ? task.assigneeActorEntityId
        : input.assigneeActorEntityId,
  };
  await prepared?.save();
  const objectPatches = taskObjectChanges(task, input, plan.changes);
  const selectionChange = prepared?.change ?? prepared?.selectionChange;
  const variantChange = selectionChange && {
    ...selectionChange,
    patch: {
      before: {
        ...selectionChange.patch?.before,
        ...Object.fromEntries(objectPatches.map((patch) => [patch.fieldId, patch.before])),
      },
      after: {
        ...selectionChange.patch?.after,
        ...Object.fromEntries(objectPatches.map((patch) => [patch.fieldId, patch.after])),
      },
    },
  };
  const patchesByAction = new Map(
    Object.entries(taskActivityActionFields).map(([action, fieldId]) => [
      action,
      objectPatches.filter((patch) => patch.fieldId === fieldId),
    ]),
  );
  const lifecycleAction = changes.includes("status_changed") ? "status_changed" : "updated";
  const variantAction = prepared?.change ? lifecycleAction : changes[0];
  const events = await recordActivities(
    ctx,
    [
      ...changes,
      ...(prepared?.change && !changes.includes("status_changed") ? ["updated" as const] : []),
    ].map((action) => ({
      entityId,
      action,
      objectChanges: patchesByAction.get(action),
      variantChange: action === variantAction ? variantChange : undefined,
      objectOnly: action === "updated" || undefined,
    })),
    [{ entityId, entityType: "task", accessEntityId: task.projectEntityId }],
  );
  await applicationEvents.emit("task.updated", {
    context: ctx,
    activities: events,
    before: task,
    after: updated,
    changedFields: [
      ...changes.map((action) => taskUpdateFields[action]),
      ...(prepared?.change ? ["variant" as const] : []),
    ],
    completion,
  });
  return updated;
}

export function taskRepository(context: RepositoryContext) {
  const tasks = workspaceTasks(context.scope.organizationId);
  const { db, scope } = context;
  const taskWhere = (id: string) =>
    and(eq(tasks.organizationId, scope.organizationId), eq(tasks.entityId, id));

  async function requireTask<Level extends PermissionLevel = "view">(
    entityId: string,
    // SAFETY: Level defaults to "view", so the omitted argument is "view".
    level: Level = "view" as Level,
  ): Promise<Authorized<TaskRow, Level>> {
    const row = await readTask(context, entityId, level);
    if (level !== "view" && row.archived) throw new ValidationError(archivedProjectMessage);
    if (level !== "view") requireUnarchived(row, archivedTaskMessage);
    // SAFETY: the task is readable at `level`, which is what Authorized records.
    return row.task as Authorized<TaskRow, Level>;
  }

  return {
    ...taskLifecycle(context),
    assigned: () => assignedTasks(context),
    get: requireTask,
    /** A task link needs only its current project, not the task's description or archive state. */
    async getLocation(entityId: string) {
      const [row] = await db
        .select({ projectEntityId: tasks.projectEntityId })
        .from(tasks)
        .where(and(taskWhere(entityId), context.readable(tasks.entityId, "view", "task")));
      if (!row) return context.deny(entityId, "view", { type: "task" });
      return row;
    },
    /** A readable task with its archive state, for writes that check it in their own order. */
    async getWithArchiveState(entityId: string) {
      const { task, archived, archivedAt } = await readTask(context, entityId, "view");
      return { task, archived, archivedAt };
    },
    async exportPage(projectEntityId: string, afterEntityId?: string) {
      return queryTasks(context, {
        projectEntityId,
        archived: "all",
        afterEntityId,
        limit: 100,
        ascending: true,
      });
    },
    async create(input: CreateTaskInput) {
      return context.transaction(async (ctx) => {
        const project = await ctx.requireAccess(input.projectEntityId, "edit");
        return createTaskInProject(ctx, project, input);
      });
    },
    async list(projectEntityId: string) {
      return (await queryTasks(context, { projectEntityId, archived: "all", ascending: true })).map(
        (row) => row.task,
      );
    },
    async update(
      entityId: string,
      input: Partial<TaskFields>,
      expectedProjectEntityId?: string,
    ): Promise<TaskRow> {
      return context.transaction(async (ctx) => {
        const probe = await requireTaskWrite(ctx, entityId);
        if (expectedProjectEntityId && probe.task.projectEntityId !== expectedProjectEntityId)
          throw new AccessDeniedError();
        return updateTaskFields(ctx, probe, input);
      });
    },
    ensureDiscussion: (entityId: string, expectedProjectEntityId?: string) =>
      ensureTaskDiscussion(context, entityId, expectedProjectEntityId),
    /** Links the task to another one. `relation` is how this task relates to the other. */
    async addLink(
      entityId: string,
      relation: TaskLinkRelation,
      otherEntityId: string,
      expectedProjectEntityId?: string,
    ) {
      return context.transaction(async (ctx) => {
        const repository = taskRepository(ctx);
        const task = await repository.get(entityId, "edit");
        if (expectedProjectEntityId && task.projectEntityId !== expectedProjectEntityId)
          throw new AccessDeniedError();
        const other = await repository.getWithArchiveState(otherEntityId);
        if (other.archived) throw new ValidationError(archivedProjectMessage);
        requireUnarchived(other, "Restore the other task first.");
        return addTaskLink(ctx, task, other.task, relation);
      });
    },
    async removeLink(entityId: string, linkId: string, expectedProjectEntityId?: string) {
      return context.transaction(async (ctx) => {
        const task = await taskRepository(ctx).get(entityId, "edit");
        if (expectedProjectEntityId && task.projectEntityId !== expectedProjectEntityId)
          throw new AccessDeniedError();
        return removeTaskLink(ctx, task, linkId);
      });
    },
    async listLinks(entityId: string) {
      await requireTask(entityId);
      return linksOfTask(context, entityId);
    },
  };
}
