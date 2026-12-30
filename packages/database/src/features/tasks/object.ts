import {
  taskPriorityValues,
  taskStatusValues,
  type TaskPriority,
} from "@substrate/contracts/tasks";

import { entities } from "../../core/entities/schema";
import { fieldActive } from "../../core/objects/availability";
import { defineObject } from "../../core/objects/definition";
import { objectProjection } from "../../core/objects/projection";
import { fieldCodec, nullableCodec } from "../../core/objects/scalars";
import { requiredText } from "../../core/validation";
import { ValidationError } from "../../errors";
import { appliedLabelIds } from "../labels/repository";
import { taskHeader } from "./record";
import { workspaceTasks } from "./tasks.schema";
import { sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

export function taskObject(
  organizationId: string,
  header: typeof taskHeader | typeof entities = taskHeader,
) {
  const tasks = workspaceTasks(organizationId);
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "task" },
    revision: 1,
    primaryFieldId: "title",
    fields: {
      title: {
        owner: "tasks",
        label: "Title",
        type: "text",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => {
          return requiredText(z.string().parse(value), 300);
        }),
        binding: {
          key: "task.title",
          events: "scalar",
          partition: "header",
          select: header.title,
          read: (row) => row.title,
        },
        title: (value: string) => value,
      },
      description: {
        owner: "tasks",
        label: "Description",
        type: "text",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => z.string().parse(value)),
        binding: {
          key: "task.description",
          events: "scalar",
          partition: "task",
          select: tasks.description,
          read: (row) => row.description,
        },
      },
      priority: {
        owner: "tasks",
        label: "Priority",
        type: "select",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => {
          const parsed = z.enum(taskPriorityValues).safeParse(value);
          if (!parsed.success) throw new ValidationError("Invalid priority.");
          return parsed.data;
        }),
        binding: {
          key: "task.priority",
          events: "scalar",
          partition: "task",
          select: tasks.priority,
          read: (row) => row.priority,
        },
      },
      dueDate: {
        owner: "tasks",
        label: "Due date",
        type: "date",
        cardinality: "one",
        operations: ["read", "write"],
        codec: nullableCodec(
          fieldCodec((value) => {
            const date = z.string().parse(value);
            if (
              !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
              Number.isNaN(Date.parse(date)) ||
              new Date(date).toISOString().slice(0, 10) !== date
            )
              throw new ValidationError("Enter a valid due date.");
            return date;
          }),
        ),
        binding: {
          key: "task.dueDate",
          events: "scalar",
          partition: "task",
          select: tasks.dueDate,
          read: (row) => row.dueDate,
        },
      },
      status: {
        owner: "tasks",
        label: "Status",
        type: "select",
        cardinality: "one",
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => z.enum(taskStatusValues).parse(value)),
        binding: {
          key: "task.status",
          partition: "native",
          select: tasks.status,
          read: (row) => row.status,
        },
      },
      assigneeActorEntityId: {
        owner: "tasks",
        label: "Assignee",
        type: "record",
        cardinality: "one",
        reference: { target: { type: "entities", types: ["actor"] }, inverse: "task" },
        operations: ["read"],
        protected: true,
        codec: nullableCodec(fieldCodec((value) => z.uuid().parse(value))),
        binding: {
          key: "task.assignee",
          partition: "native",
          select: header.responsibleActorEntityId,
          read: (row) => row.assigneeActorEntityId,
        },
      },
      projectEntityId: {
        owner: "tasks",
        label: "Project",
        type: "record",
        cardinality: "one",
        reference: { target: { type: "entities", types: ["project"] }, inverse: "task" },
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => z.uuid().parse(value)),
        binding: {
          key: "task.project",
          partition: "native",
          select: tasks.projectEntityId,
          read: (row) => row.projectEntityId,
        },
      },
      parentTaskEntityId: {
        owner: "tasks",
        label: "Parent",
        type: "record",
        cardinality: "one",
        reference: { target: { type: "entities", types: ["task"] }, inverse: "subtask" },
        operations: ["read"],
        protected: true,
        codec: nullableCodec(fieldCodec((value) => z.uuid().parse(value))),
        binding: {
          key: "task.parent",
          partition: "native",
          select: tasks.parentTaskEntityId,
          read: (row) => row.parentTaskEntityId,
        },
      },
    },
  });
}

export function taskScalars(
  organizationId: string,
  tasks: Record<"description" | "priority" | "dueDate", SQLWrapper> = workspaceTasks(
    organizationId,
  ),
) {
  return {
    description: sql<string>`case when ${fieldActive(organizationId, "task", "description")} then ${tasks.description} else '' end`,
    priority: sql<TaskPriority>`case when ${fieldActive(organizationId, "task", "priority")} then ${tasks.priority} else 'none' end`,
    dueDate: sql<
      string | null
    >`case when ${fieldActive(organizationId, "task", "dueDate")} then ${tasks.dueDate} end`,
  };
}

/** Public task fields only. The list query supplies its unaliased entity header. */
export function taskProjection(organizationId: string, header?: Parameters<typeof taskObject>[1]) {
  const tasks = workspaceTasks(organizationId);
  return {
    entityId: tasks.entityId,
    organizationId: tasks.organizationId,
    entityType: tasks.entityType,
    projectEntityId: tasks.projectEntityId,
    parentTaskEntityId: tasks.parentTaskEntityId,
    labelIds: appliedLabelIds(organizationId, tasks.entityId),
    sourceThreadDiscussion: tasks.sourceThreadDiscussion,
    ...objectProjection(taskObject(organizationId, header), [
      "title",
      "status",
      "assigneeActorEntityId",
    ]),
    ...taskScalars(organizationId, tasks),
  };
}
