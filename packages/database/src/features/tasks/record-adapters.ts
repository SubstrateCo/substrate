import type { TaskStatus } from "@substrate/contracts/tasks";

import { searchDocument } from "../../core/search/indexing";
import { matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { messagingConversations } from "../messaging/schema";
import { projects } from "../projects/schema";
import { liveProjectTasks } from "./access";
import { tasks } from "./tasks.schema";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";

const task = (organizationId: string, column: SQLWrapper, entityId: string) =>
  and(eq(tasks.organizationId, organizationId), eq(column, entityId));

export const taskRecordAdapters = {
  task: {
    structure: [
      {
        relation: "project",
        ids: ({ organizationId, entityId }) =>
          sql`SELECT ${tasks.projectEntityId} AS id FROM ${tasks} WHERE ${task(organizationId, tasks.entityId, entityId)}`,
      },
      {
        relation: "parent",
        ids: ({ organizationId, entityId }) =>
          sql`SELECT ${tasks.parentTaskEntityId} AS id FROM ${tasks} WHERE ${task(organizationId, tasks.entityId, entityId)}`,
      },
      {
        relation: "subtask",
        ids: ({ organizationId, entityId }) =>
          sql`SELECT ${tasks.entityId} AS id FROM ${tasks} WHERE ${task(organizationId, tasks.parentTaskEntityId, entityId)}`,
      },
    ],
    contentSearch: ({ organizationId, entityId, title }, { words }) =>
      sql`EXISTS (SELECT 1 FROM ${tasks} WHERE ${tasks.organizationId} = ${organizationId}
        AND ${tasks.entityId} = ${entityId}
        AND ${matchesWords(searchDocument(title, tasks.description), words)})`,
    status: ({ organizationId, entityId }) =>
      sql<TaskStatus | null>`(SELECT ${tasks.status}::text FROM ${tasks}
        WHERE ${tasks.organizationId} = ${organizationId} AND ${tasks.entityId} = ${entityId})`,
  },
  project: {
    structure: [
      {
        relation: "task",
        ids: (record) => sql`SELECT ${tasks.entityId} AS id FROM ${tasks}
          WHERE ${liveProjectTasks(record, record.entityId)}`,
      },
    ],
    contentSearch: ({ organizationId, entityId, title }, { words }) =>
      sql`EXISTS (SELECT 1 FROM ${projects} WHERE ${projects.organizationId} = ${organizationId}
        AND ${projects.entityId} = ${entityId}
        AND ${matchesWords(searchDocument(title, projects.description), words)})`,
    messages: {
      // A project's discussion includes its live tasks' references and their discussions.
      referencedIds: (record) =>
        sql`SELECT ${tasks.entityId} FROM ${tasks} WHERE ${liveProjectTasks(record, record.entityId)}`,
      conversationIds: (record) => sql`SELECT ${messagingConversations.id}
        FROM ${messagingConversations} JOIN ${tasks}
          ON ${tasks.entityId} = ${messagingConversations.subjectEntityId}
        WHERE ${messagingConversations.organizationId} = ${record.organizationId}
          AND ${liveProjectTasks(record, record.entityId)}`,
    },
  },
} as const satisfies Partial<RecordAdapters>;
