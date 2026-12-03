import type { TaskStatus } from "@substrate/contracts/tasks";

export function isClosedTask(task: { status: TaskStatus }) {
  return task.status === "completed" || task.status === "canceled";
}

/** Archived tasks leave the project's list and board and show only in its Archived tab. */
export function isArchivedTask(task: { archivedAt?: string | null }) {
  return !!task.archivedAt;
}

export const hiddenTask = "A task you can’t open";
export const hiddenTaskInline = "a task you can’t open";
