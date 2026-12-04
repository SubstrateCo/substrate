import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { joinActorAccount, joinedActorName } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { archiveFilter } from "../../../core/entities/archive";
import { headerAlias, headerOn } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { createdFromLink } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import { entityCursor, type RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { messageEntityReferences } from "../../context/schema";
import { visibleConversationIds } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { projectHeader } from "../../projects/record";
import { liveProjectTasks, liveTask } from "../access";
import type { TaskRow } from "../record";
import { tasks } from "../tasks.schema";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

interface QueryPage {
  limit?: number;
  since?: Date;
  until?: Date;
  ascending?: boolean;
  before?: { at: string; id: string };
}

const assigneeDisplayName = joinedActorName();
// These queries join the task's own `entities` row, which holds its header.
const taskColumns = {
  ...getTableColumns(tasks),
  title: entities.title,
  assigneeActorEntityId: entities.responsibleActorEntityId,
};
const projectOfTask = headerOn(projectHeader, {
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
// Whole milliseconds, so the order and a JavaScript cursor agree on equal times.
const updatedMs = sql`date_trunc('milliseconds', ${entities.updatedAt})`;
const olderThan = (time: SQL, id: SQLWrapper, before?: { at: string; id: string }) =>
  before ? sql`(${time}, ${id}) < (${before.at}::timestamptz, ${before.id}::uuid)` : undefined;

export async function queryTasks(
  ctx: RepositoryContext,
  input: QueryPage & {
    /** Omitted: tasks of every active project the reader can open. */
    projectEntityId?: string;
    /** Archived tasks are left out unless this asks for them. */
    archived?: RecordArchiveFilter;
    statuses?: TaskStatus[];
    assigneeActorEntityId?: string;
    parentTaskEntityId?: string | null;
    /** Only tasks due before this day (YYYY-MM-DD). */
    dueBefore?: string;
    /** Only follow-up tasks created from this record. */
    createdFromEntityId?: string;
    afterEntityId?: string;
  },
) {
  if (input.projectEntityId)
    await ctx.requireAccess(input.projectEntityId, "view", { type: "project" });
  if (input.createdFromEntityId) await ctx.requireAccess(input.createdFromEntityId, "view");
  const inScope = input.projectEntityId
    ? liveProjectTasks(ctx.scope, input.projectEntityId)
    : and(
        eq(tasks.organizationId, ctx.scope.organizationId),
        liveTask(),
        isNull(projectHeader.archivedAt),
        ctx.readable(projectHeader.entityId, "view", "project"),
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
        task: taskColumns,
        assignee: assigneeColumns,
        projectName: projectHeader.title,
        updatedAt: entities.updatedAt,
        archivedAt: entities.archivedAt,
      })
      .from(tasks)
      .innerJoin(entities, eq(entities.entityId, tasks.entityId))
      .innerJoin(projectHeader, projectOfTask)
      .leftJoin(actors, assigneeOn(ctx.scope.organizationId))
      .$dynamic(),
  )
    .where(
      and(
        inScope,
        archiveFilter(entities, input.archived),
        input.statuses ? inArray(tasks.status, input.statuses) : undefined,
        input.dueBefore ? lt(tasks.dueDate, input.dueBefore) : undefined,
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
        olderThan(updatedMs, tasks.entityId, input.before),
      ),
    )
    .orderBy(
      ...(input.ascending ? [asc(tasks.entityId)] : [desc(updatedMs), desc(tasks.entityId)]),
    );
  return input.limit === undefined ? query : query.limit(input.limit);
}

export async function queryTaskDetail(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  task: TaskRow,
) {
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
        liveTask(subtask.entityId),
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
  const references = and(
    eq(messageEntityReferences.organizationId, scope.organizationId),
    eq(messageEntityReferences.entityId, taskId),
    inArray(messageEntityReferences.conversationId, visibleConversationIds(db, identity)),
  );
  const source = db
    .select({
      message: sql`json_build_object('id', ${messagingMessages.id},
        'conversationId', ${messagingMessages.conversationId}, 'threadId', ${messagingMessages.threadId})`,
    })
    .from(messageEntityReferences)
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(and(references, eq(messageEntityReferences.purpose, "source")))
    .orderBy(asc(messageEntityReferences.createdAt))
    .limit(1);
  const [row] = await joinActorAccount(
    db
      .select({
        assignee: assigneeColumns,
        projectName: projectHeader.title,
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
      .innerJoin(projectHeader, projectOfTask)
      .leftJoin(actors, assigneeOn(scope.organizationId))
      .$dynamic(),
  )
    .leftJoin(
      parent,
      and(
        eq(parent.organizationId, scope.organizationId),
        eq(parent.entityId, tasks.parentTaskEntityId),
        liveTask(parent.entityId),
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
