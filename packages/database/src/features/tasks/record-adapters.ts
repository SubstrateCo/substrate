import type { TaskStatus } from "@substrate/contracts/tasks";

import { fieldActive } from "../../core/objects/availability";
import { searchDocument } from "../../core/search/indexing";
import { matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { messagingConversations } from "../messaging/schema";
import { workspaceProjects } from "../projects/schema";
import { liveProjectTasks } from "./access";
import { workspaceTasks } from "./tasks.schema";
import { sql } from "drizzle-orm";

function taskIds(
  select: "projectEntityId" | "parentTaskEntityId" | "entityId",
  match: "entityId" | "parentTaskEntityId",
) {
  return ({ organizationId, entityId }: { organizationId: string; entityId: string }) => {
    const tasks = workspaceTasks(organizationId);
    return sql`SELECT ${tasks[select]} AS id FROM ${tasks}
      WHERE ${tasks.organizationId} = ${organizationId} AND ${tasks[match]} = ${entityId}`;
  };
}

function projectTaskIds(record: { organizationId: string; entityId: string }) {
  const tasks = workspaceTasks(record.organizationId);
  return sql`SELECT ${tasks.entityId} AS id FROM ${tasks}
    WHERE ${liveProjectTasks(tasks, record, record.entityId)}`;
}

export const taskRecordAdapters = {
  task: {
    structure: [
      {
        relation: "project",
        ids: taskIds("projectEntityId", "entityId"),
      },
      {
        relation: "parent",
        ids: taskIds("parentTaskEntityId", "entityId"),
      },
      {
        relation: "subtask",
        ids: taskIds("entityId", "parentTaskEntityId"),
      },
    ],
    contentSearch: ({ organizationId, entityId }, { words }) => {
      const tasks = workspaceTasks(organizationId);
      return sql`EXISTS (SELECT 1 FROM ${tasks} WHERE ${tasks.organizationId} = ${organizationId}
        AND ${tasks.entityId} = ${entityId}
        AND ${fieldActive(organizationId, "task", "description")}
        AND ${matchesWords(searchDocument(tasks.description), words)})`;
    },
    status: ({ organizationId, entityId }) => {
      const tasks = workspaceTasks(organizationId);
      return sql<TaskStatus | null>`(SELECT ${tasks.status}::text FROM ${tasks}
        WHERE ${tasks.organizationId} = ${organizationId} AND ${tasks.entityId} = ${entityId})`;
    },
  },
  project: {
    structure: [
      {
        relation: "task",
        ids: projectTaskIds,
      },
    ],
    contentSearch: ({ organizationId, entityId }, { words }) => {
      const projects = workspaceProjects(organizationId);
      return sql`EXISTS (SELECT 1 FROM ${projects} WHERE ${projects.organizationId} = ${organizationId}
        AND ${projects.entityId} = ${entityId}
        AND ${fieldActive(organizationId, "project", "description")}
        AND ${matchesWords(searchDocument(projects.description), words)})`;
    },
    messages: {
      referencedIds: projectTaskIds,
      conversationIds: (record) => {
        const tasks = workspaceTasks(record.organizationId);
        return sql`SELECT ${messagingConversations.id}
        FROM ${messagingConversations} JOIN ${tasks}
          ON ${tasks.entityId} = ${messagingConversations.subjectEntityId}
        WHERE ${messagingConversations.organizationId} = ${record.organizationId}
          AND ${liveProjectTasks(tasks, record, record.entityId)}`;
      },
    },
  },
} as const satisfies Partial<RecordAdapters>;
