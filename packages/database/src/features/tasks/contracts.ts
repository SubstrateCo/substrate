import type { TaskPriority, TaskStatus } from "@substrate/contracts/tasks";

export interface TaskFields {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeActorEntityId: string | null;
  dueDate: string | null;
  labelIds: string[];
}

export interface CreateTaskInput extends Partial<Omit<TaskFields, "title">> {
  projectEntityId: string;
  parentTaskEntityId?: string;
  attachmentFileIds?: string[];
  title: string;
}
