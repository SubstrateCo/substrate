import type { InboxSource } from "@substrate/contracts/inbox-zero";

import { joinedActorName } from "../../core/actors/joined-profile";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { projectHeader } from "../projects/record";
import { taskScalars } from "../tasks/object";
import { taskHeader } from "../tasks/record";
import { workspaceTasks } from "../tasks/tasks.schema";
import { inboxChannelReadable } from "./channel-access";
import { sql } from "drizzle-orm";

/** Select the first matching source in SQL, before counting or paging its records. */
export function inboxSources(sources: InboxSource[]) {
  return sql`VALUES ${sql.join(
    sources.map(
      (source, index) =>
        sql`(${source.id}::uuid, ${index}::integer, ${source.kind}::text,
          ${source.kind === "tasks" ? source.projectId : source.conversationId}::uuid)`,
    ),
    sql`, `,
  )}`;
}

export function inboxTasks(ctx: RepositoryContext, owner: RepositoryContext) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  return sql`
    SELECT source.id AS source_id, source.position, ${tasks.entityId} AS id,
      'task'::text AS kind
    FROM ${tasks}
    JOIN ${entities} task_header ON ${taskHeader.entityId} = ${tasks.entityId}
      AND ${taskHeader.organizationId} = ${tasks.organizationId}
    JOIN ${entities} project_header ON ${projectHeader.entityId} = ${tasks.projectEntityId}
      AND ${projectHeader.organizationId} = ${tasks.organizationId}
    JOIN LATERAL (
      SELECT id, position FROM inbox_sources
      WHERE kind = 'tasks' AND (target_id IS NULL OR target_id = ${tasks.projectEntityId})
      ORDER BY position LIMIT 1
    ) source ON true
    WHERE ${tasks.organizationId} = ${ctx.scope.organizationId}
      AND ${taskHeader.responsibleActorEntityId} = ${owner.scope.actorEntityId}
      AND ${taskHeader.archivedAt} IS NULL AND ${projectHeader.archivedAt} IS NULL
      AND ${tasks.status} NOT IN ('completed', 'canceled')
      AND ${readableJoinedEntity(ctx.scope, taskHeader, projectHeader, "view", ["task"])}
      AND ${readableJoinedEntity(owner.scope, taskHeader, projectHeader, "view", ["task"])}
  `;
}

export function inboxThreads(ctx: RepositoryContext, owner: RepositoryContext) {
  return sql`
    SELECT source.id AS source_id, source.position, ${messagingMessages.id} AS id,
      'thread'::text AS kind
    FROM ${messagingConversations}
    JOIN ${entities} ON ${entities.entityId} = ${messagingConversations.channelEntityId}
      AND ${entities.organizationId} = ${messagingConversations.organizationId}
    JOIN ${messagingMessages} ON ${messagingMessages.conversationId} = ${messagingConversations.id}
    JOIN LATERAL (
      SELECT id, position FROM inbox_sources
      WHERE kind = 'channel' AND target_id = ${messagingConversations.id}
      ORDER BY position LIMIT 1
    ) source ON true
    WHERE ${inboxChannelReadable(ctx, owner.scope.actorEntityId)}
      AND ${messagingMessages.threadId} IS NULL
      AND ${messagingMessages.deletedAt} IS NULL
      AND ${messagingMessages.settledAt} IS NULL
  `;
}

/** Hydrate only the bounded key page, never the full set used by counts. */
export function inboxTaskItems(ctx: RepositoryContext) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const { dueDate } = taskScalars(ctx.scope.organizationId, tasks);
  return sql`
    SELECT page.position, page.id,
      jsonb_build_object(
        'kind', 'task', 'sourceId', page.source_id, 'entityId', ${tasks.entityId},
        'title', ${taskHeader.title}, 'projectId', ${tasks.projectEntityId},
        'projectName', ${projectHeader.title}, 'dueDate', ${dueDate},
        'status', ${tasks.status}, 'completion', null
      ) AS item
    FROM page
    JOIN ${tasks} ON page.kind = 'task' AND ${tasks.entityId} = page.id
      AND ${tasks.organizationId} = ${ctx.scope.organizationId}
    JOIN ${entities} task_header ON ${taskHeader.entityId} = ${tasks.entityId}
      AND ${taskHeader.organizationId} = ${tasks.organizationId}
    JOIN ${entities} project_header ON ${projectHeader.entityId} = ${tasks.projectEntityId}
      AND ${projectHeader.organizationId} = ${tasks.organizationId}
  `;
}

export function inboxThreadItems() {
  return sql`
    SELECT page.position, page.id,
      jsonb_build_object(
        'kind', 'thread', 'sourceId', page.source_id,
        'conversationId', ${messagingMessages.conversationId}, 'messageId', ${messagingMessages.id},
        'excerpt', ${messagingMessages.body}, 'authorName', coalesce(${joinedActorName()}, 'Someone'),
        'createdAt', ${messagingMessages.createdAt}
      ) AS item
    FROM page
    JOIN ${messagingMessages} ON page.kind = 'thread' AND ${messagingMessages.id} = page.id
    LEFT JOIN ${actors} ON ${actors.entityId} = ${messagingMessages.authorActorEntityId}
      AND ${actors.organizationId} = ${messagingMessages.authorOrganizationId}
    LEFT JOIN ${userAgents} ON ${userAgents.id} = ${actors.userAgentId}
    LEFT JOIN ${user} ON ${user.id} = ${actors.userId}
  `;
}
