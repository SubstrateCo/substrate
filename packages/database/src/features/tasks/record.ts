import { headerAlias, headerOn } from "../../core/entities/header";
import type { tasks, workspaceTasks } from "./tasks.schema";

export const taskHeader = headerAlias("task_header");
export const taskHeaderOn = (tasks: ReturnType<typeof workspaceTasks>) =>
  headerOn(taskHeader, tasks);

export type TaskRow = typeof tasks.$inferSelect & {
  labelIds: string[];
  title: string;
  assigneeActorEntityId: string | null;
};
