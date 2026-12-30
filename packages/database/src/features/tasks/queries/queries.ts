import type { TaskPriority, TaskStatus } from "@substrate/contracts/tasks";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { joinActorAccount, joinedActorName } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { archiveFilter } from "../../../core/entities/archive";
import { headerAlias, headerOn } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { createdFromLink } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import { fieldActive, requireActiveFields } from "../../../core/objects/availability";
import { entityCursor, type RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { messageEntityReferences } from "../../context/schema";
import { appliedLabels, labeledEntities } from "../../labels/repository";
import { visibleConversationIds } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { projectHeader } from "../../projects/record";
import { liveProjectTasks, liveTask } from "../access";
import { taskConfiguration, taskConfigurations } from "../configuration";
import { taskProjection } from "../object";
import type { TaskRow } from "../record";
import { workspaceTasks } from "../tasks.schema";
import { and, asc, desc, eq, exists, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { alias, type SelectedFieldsFlat } from "drizzle-orm/pg-core";

interface QueryPage {
  limit?: number;
  since?: Date;
  until?: Date;
  ascending?: boolean;
  before?: { at: string; id: string };
}

const assigneeDisplayName = joinedActorName();
const projectOfTask = (tasks: ReturnType<typeof workspaceTasks>) =>
  headerOn(projectHeader, {
    organizationId: tasks.organizationId,
    entityId: tasks.projectEntityId,
  });
const assigneeColumns = { id: actors.entityId, name: assigneeDisplayName, type: actors.type };
/** Left-joins the task's assignee, its responsible actor, in the organization. */
const assigneeOn = (organizationId: string) =>
  and(
    eq(actors.entityId, entities.responsibleActorEntityId),
    eq(actors.organizationId, organizationId),
  );
const parentHeader = headerAlias("parent_task_header");
// The newest-first order is on the stored time, not an expression of it, so an index can serve it.
const cursorUpdatedAt = sql<string>`to_char(${entities.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const olderThan = (before?: { at: string; id: string }) =>
  before
    ? sql`(${entities.updatedAt}, ${entities.entityId}) < (${before.at}::timestamptz, ${before.id}::uuid)`
    : undefined;

export function queryTasks(ctx: RepositoryContext, input: TaskQueryInput) {
  return queryTaskRows(ctx, input, taskProjection(ctx.scope.organizationId, entities));
}

/** Task list fields, without the description read by the task's detail or export. */
export async function queryTaskSummaries(ctx: RepositoryContext, input: TaskQueryInput) {
  const rows = await queryNativeTaskSummaries(ctx, input);
  const configured = await taskConfigurations(
    ctx,
    rows.map((row) => row.task),
  );
  return rows.map((row, index) => ({ ...row, task: configured[index]! }));
}

/** Native summaries for adapters that expose configuration through separate metadata. */
export function queryNativeTaskSummaries(ctx: RepositoryContext, input: TaskQueryInput) {
  const { description: _description, ...summary } = taskProjection(
    ctx.scope.organizationId,
    entities,
  );
  return queryTaskRows(ctx, input, summary);
}

type TaskQueryInput = QueryPage & {
  /** Omitted: tasks of every active project the reader can open. */
  projectEntityId?: string;
  /** Archived tasks are left out unless this asks for them. */
  archived?: RecordArchiveState;
  statuses?: TaskStatus[];
  labelIds?: string[];
  assigneeActorEntityId?: string;
  parentTaskEntityId?: string | null;
  priorities?: TaskPriority[];
  /** Only tasks due before this day (YYYY-MM-DD). */
  dueBefore?: string;
  /** Only tasks due on or after this day (YYYY-MM-DD). */
  dueFrom?: string;
  /** Only tasks whose header changed at or after this time. */
  updatedSince?: Date;
  /** Only follow-up tasks created from this record. */
  createdFromEntityId?: string;
  afterEntityId?: string;
};

async function queryTaskRows<T extends SelectedFieldsFlat>(
  ctx: RepositoryContext,
  input: TaskQueryInput,
  columns: T,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  if (input.projectEntityId)
    await ctx.requireAccess(input.projectEntityId, "view", { type: "project" });
  if (input.createdFromEntityId) await ctx.requireAccess(input.createdFromEntityId, "view");
  const due = input.dueBefore ?? input.dueFrom;
  await requireActiveFields(ctx, "task", { priority: input.priorities, dueDate: due });
  // The readable active projects are read first: as a join, the planner estimates the access
  // check at one row and sorts every task instead of walking `entities_task_updated_idx`.
  const projectIds = input.projectEntityId
    ? []
    : (
        await ctx.db
          .select({ id: projectHeader.entityId })
          .from(projectHeader)
          .where(
            and(
              eq(projectHeader.organizationId, ctx.scope.organizationId),
              eq(projectHeader.entityType, "project"),
              isNull(projectHeader.archivedAt),
              ctx.readable(projectHeader.entityId, "view", "project"),
            ),
          )
      ).map((row) => row.id);
  if (!input.projectEntityId && !projectIds.length) return [];
  const inScope = input.projectEntityId
    ? liveProjectTasks(tasks, ctx.scope, input.projectEntityId)
    : and(
        eq(tasks.organizationId, ctx.scope.organizationId),
        inArray(tasks.projectEntityId, projectIds),
        liveTask(tasks),
      );
  const afterEntityId = entityCursor(input.afterEntityId);
  if (afterEntityId && !input.ascending) throw new ValidationError("Invalid cursor.");
  if (input.before && input.ascending) throw new ValidationError("Invalid cursor.");
  let parentFilter;
  if (input.parentTaskEntityId === null) parentFilter = isNull(tasks.parentTaskEntityId);
  else if (input.parentTaskEntityId)
    parentFilter = eq(tasks.parentTaskEntityId, input.parentTaskEntityId);
  const query = joinActorAccount(
    ctx.db
      .select({
        task: columns,
        assignee: assigneeColumns,
        projectName: projectHeader.title,
        labels: appliedLabels(ctx.scope.organizationId, tasks.entityId),
        updatedAt: entities.updatedAt,
        cursorUpdatedAt,
        archivedAt: entities.archivedAt,
      })
      .from(tasks)
      .innerJoin(entities, eq(entities.entityId, tasks.entityId))
      .innerJoin(projectHeader, projectOfTask(tasks))
      .leftJoin(actors, assigneeOn(ctx.scope.organizationId))
      .$dynamic(),
  )
    .where(
      and(
        inScope,
        // Implied by the join; stated so the order can come from an index of task headers.
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.entityType, "task"),
        archiveFilter(entities, input.archived),
        input.statuses ? inArray(tasks.status, input.statuses) : undefined,
        input.labelIds?.length
          ? sql`${tasks.entityId} IN (${labeledEntities(ctx.scope.organizationId, input.labelIds)})`
          : undefined,
        input.priorities ? fieldActive(ctx.scope.organizationId, "task", "priority") : undefined,
        due ? fieldActive(ctx.scope.organizationId, "task", "dueDate") : undefined,
        input.priorities ? inArray(tasks.priority, input.priorities) : undefined,
        input.dueBefore ? lt(tasks.dueDate, input.dueBefore) : undefined,
        input.dueFrom ? gte(tasks.dueDate, input.dueFrom) : undefined,
        input.updatedSince ? gte(entities.updatedAt, input.updatedSince) : undefined,
        input.assigneeActorEntityId
          ? eq(entities.responsibleActorEntityId, input.assigneeActorEntityId)
          : undefined,
        parentFilter,
        input.createdFromEntityId
          ? exists(
              ctx.db
                .select({ id: entityLinks.id })
                .from(entityLinks)
                .where(
                  and(
                    eq(entityLinks.organizationId, ctx.scope.organizationId),
                    createdFromLink(tasks.entityId, input.createdFromEntityId),
                  ),
                ),
            )
          : undefined,
        afterEntityId ? gt(tasks.entityId, afterEntityId) : undefined,
        olderThan(input.before),
      ),
    )
    .orderBy(
      ...(input.ascending
        ? [asc(tasks.entityId)]
        : [desc(entities.updatedAt), desc(entities.entityId)]),
    );
  return input.limit === undefined ? query : query.limit(input.limit);
}

function taskSourceQuery(ctx: RepositoryContext, identity: SessionIdentity, taskId: string) {
  const { db, scope } = ctx;
  const references = and(
    eq(messageEntityReferences.organizationId, scope.organizationId),
    eq(messageEntityReferences.entityId, taskId),
    inArray(messageEntityReferences.conversationId, visibleConversationIds(db, identity)),
  );
  return db
    .select({
      message: sql<{
        id: string;
        conversationId: string;
        threadId: string | null;
      }>`json_build_object('id', ${messagingMessages.id},
        'conversationId', ${messagingMessages.conversationId}, 'threadId', ${messagingMessages.threadId})`,
    })
    .from(messageEntityReferences)
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(and(references, eq(messageEntityReferences.purpose, "source")))
    .orderBy(asc(messageEntityReferences.createdAt))
    .limit(1);
}

/** The first visible source of a task whose access the caller already checked. */
export async function queryTaskSource(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  taskId: string,
) {
  const [row] = await taskSourceQuery(ctx, identity, taskId);
  return row?.message;
}

export async function queryTaskDetail(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  task: TaskRow,
) {
  const result = await queryNativeTaskDetail(ctx, identity, task);
  const { variants, extensions } = await taskConfiguration(ctx, task);
  return { ...result, detail: { ...result.detail, variants, extensions } };
}

/** Native detail for adapters that expose configuration through separate metadata. */
export async function queryNativeTaskDetail(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  task: TaskRow,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const { db, scope } = ctx;
  const taskId = task.entityId;
  const parent = alias(tasks, "parent");
  const subtask = alias(tasks, "subtask");
  const subtaskCount = db
    .select({ total: sql`count(*)` })
    .from(subtask)
    .where(
      and(
        eq(subtask.organizationId, scope.organizationId),
        eq(subtask.projectEntityId, tasks.projectEntityId),
        eq(subtask.parentTaskEntityId, tasks.entityId),
        liveTask(subtask),
      ),
    );
  const discussion = db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(
      and(
        eq(messagingConversations.organizationId, scope.organizationId),
        eq(messagingConversations.subjectEntityId, tasks.entityId),
      ),
    );
  const source = taskSourceQuery(ctx, identity, taskId);
  const [row] = await joinActorAccount(
    db
      .select({
        assignee: assigneeColumns,
        projectName: projectHeader.title,
        labels: appliedLabels(ctx.scope.organizationId, tasks.entityId),
        createdAt: entities.createdAt,
        updatedAt: entities.updatedAt,
        parentId: parent.entityId,
        parentTitle: parentHeader.title,
        subtaskCount: sql<number>`(${subtaskCount})`.mapWith(Number),
        discussionConversationId: sql<string | null>`(${discussion})`,
        source: sql<{
          id: string;
          conversationId: string;
          threadId: string | null;
        } | null>`(${source})`,
      })
      .from(tasks)
      .innerJoin(entities, eq(entities.entityId, tasks.entityId))
      .innerJoin(projectHeader, projectOfTask(tasks))
      .leftJoin(actors, assigneeOn(scope.organizationId))
      .$dynamic(),
  )
    .leftJoin(
      parent,
      and(
        eq(parent.organizationId, scope.organizationId),
        eq(parent.entityId, tasks.parentTaskEntityId),
        liveTask(parent),
      ),
    )
    .leftJoin(parentHeader, headerOn(parentHeader, parent))
    .where(and(eq(tasks.organizationId, scope.organizationId), eq(tasks.entityId, taskId)));
  if (!row) throw new AccessDeniedError();
  const { source: sourceMessage, parentId, parentTitle, ...rest } = row;
  const detail = {
    ...rest,
    parent: parentId && parentTitle !== null ? { id: parentId, title: parentTitle } : null,
  };
  return { detail, source: sourceMessage ?? undefined };
}
