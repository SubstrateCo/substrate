import type { McpInput, RecordDetail } from "@substrate/contracts/agent-tools/tools";
import type { TaskStatus } from "@substrate/contracts/tasks";
import { taskLinkRelation } from "@substrate/contracts/tasks/links";
import { utcTimestamp } from "@substrate/contracts/timestamps";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { resolveActor } from "../../agent-work/actor-alias";
import { sourceThreadDiscussion } from "../../messaging/discussion-target";
import { queryProjectSummaries } from "../../projects/queries";
import { projectRepository } from "../../projects/repository";
import { linksOfTask } from "../../tasks/links";
import { queryNativeTaskSummaries, queryNativeTaskDetail } from "../../tasks/queries/queries";
import { taskRepository } from "../../tasks/repository";
import { messageFiles, recordFiles } from "../files";
import { iso, messageRef } from "../formatting";
import { jsonCursor, pagination } from "../pagination";
import { linkSummary } from "../records/links";
import { z } from "zod";

const taskCursor = z.strictObject({ at: utcTimestamp, id: z.uuid() });

export function mcpTaskQueries(ctx: RepositoryContext, identity: SessionIdentity) {
  const { scope } = ctx;

  return {
    async listProjects(input: McpInput<"list_projects">) {
      const p = pagination(scope, "list_projects", input);
      const rows = await queryProjectSummaries(
        ctx,
        { offset: p.offset, limit: p.take },
        input.archived,
      );
      return p.page(
        rows.map((row) => ({ id: row.entityId, name: row.name, archived: !!row.archivedAt })),
      );
    },
    async getProject(input: { projectId: string }): Promise<RecordDetail<"project">> {
      const {
        project,
        level,
        members,
        taskCounts: rows,
      } = await projectRepository(ctx).getWithTaskCounts(input.projectId);
      const taskCounts: Record<TaskStatus, number> = {
        not_started: 0,
        in_progress: 0,
        in_review: 0,
        completed: 0,
        canceled: 0,
      };
      for (const row of rows) taskCounts[row.status] = row.total;
      return {
        id: project.entityId,
        name: project.name,
        description: project.description,
        taskLabels: project.taskLabels,
        archived: !!project.archivedAt,
        yourLevel: level,
        members: members.map((member) => ({
          actor: { id: member.actorEntityId, name: member.name, type: member.type },
          level: member.level,
        })),
        taskCounts,
        linked: await linkSummary(ctx, identity, project.entityId),
      };
    },
    async listTasks(input: McpInput<"list_tasks">) {
      // The position keeps the microseconds that order the page.
      const position = jsonCursor(scope, "list_tasks", input, taskCursor);
      const assignee = await resolveActor(ctx, identity, input.assigneeActorId);
      const rows = await queryNativeTaskSummaries(ctx, {
        projectEntityId: input.projectId,
        archived: input.archived,
        statuses: input.statuses,
        assigneeActorEntityId: assignee ?? undefined,
        parentTaskEntityId: input.parentTaskId,
        priorities: input.priorities,
        dueBefore: input.dueBefore,
        dueFrom: input.dueFrom,
        updatedSince: input.updatedSince ? new Date(input.updatedSince) : undefined,
        createdFromEntityId: input.sourceRecordId,
        before: position.value,
        limit: input.limit + 1,
      });
      const page = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? page.at(-1) : undefined;
      return {
        items: page.map(({ task, assignee, projectName, updatedAt, archivedAt, labels }) => ({
          id: task.entityId,
          title: task.title,
          status: task.status,
          priority: task.priority,
          labels,
          assignee,
          dueDate: task.dueDate,
          archived: !!archivedAt,
          parentTaskId: task.parentTaskEntityId,
          project: { id: task.projectEntityId, name: projectName },
          updatedAt: iso(updatedAt),
        })),
        nextCursor: position.next(last && { at: last.cursorUpdatedAt, id: last.task.entityId }),
      };
    },
    async getTask(taskId: string): Promise<RecordDetail<"task">> {
      const task = await taskRepository(ctx).get(taskId);
      const { detail, source } = await queryNativeTaskDetail(ctx, identity, task);
      const discussion = (await sourceThreadDiscussion(ctx, identity, taskId)) ?? {
        kind: "conversation" as const,
        conversationId: detail!.discussionConversationId,
        threadId: null,
        unavailable: false,
      };
      const [attachments, sourceFiles] = await Promise.all([
        recordFiles(ctx.db, ctx.scope.organizationId, taskId),
        source ? messageFiles(ctx.db, [source.id]) : undefined,
      ]);
      return {
        id: task.entityId,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        labels: detail!.labels,
        assignee: detail!.assignee,
        dueDate: task.dueDate,
        project: { id: task.projectEntityId, name: detail!.projectName },
        parent: detail!.parent,
        subtaskCount: detail!.subtaskCount,
        source: source ? messageRef(source) : null,
        attachments,
        sourceAttachments: (source && sourceFiles?.get(source.id)) || [],
        discussionConversationId: detail!.discussionConversationId,
        discussion,
        links: (await linksOfTask(ctx, taskId)).map((link) => {
          const side = link.source?.entityId === taskId ? "source" : "target";
          const other = side === "source" ? link.target : link.source;
          return {
            id: link.id,
            relation: taskLinkRelation(link.kind, side),
            task: other && {
              id: other.entityId,
              title: other.title,
              status: other.status,
              project: { id: other.projectEntityId, name: other.projectName },
            },
            blocking: link.blocking,
          };
        }),
        linked: await linkSummary(ctx, identity, taskId, ["task"]),
        createdAt: iso(detail!.createdAt),
        updatedAt: iso(detail!.updatedAt),
      };
    },
  };
}
