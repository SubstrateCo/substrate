import { headerAlias, headerOn } from "../../core/entities/header";
import { tasks } from "./tasks.schema";
import { getTableColumns } from "drizzle-orm";

export const taskHeader = headerAlias("task_header");
export const taskHeaderOn = headerOn(taskHeader, tasks);

/** A task with its header fields under their API names. Join `taskHeader` to read it. */
export const taskRecord = {
  ...getTableColumns(tasks),
  title: taskHeader.title,
  assigneeActorEntityId: taskHeader.responsibleActorEntityId,
};

export type TaskRow = typeof tasks.$inferSelect & {
  title: string;
  assigneeActorEntityId: string | null;
};
