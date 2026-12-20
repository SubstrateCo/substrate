import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import type { VariantWrite } from "@substrate/contracts/objects/variants";
import type { TaskPriority, TaskStatus } from "@substrate/contracts/tasks";

export interface TaskFields {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeActorEntityId: string | null;
  dueDate: string | null;
  labelIds: string[];
  variant?: VariantWrite;
  variantExtensions?: ScalarExtensionWrite;
}

export interface CreateTaskInput extends Partial<Omit<TaskFields, "title">> {
  projectEntityId: string;
  parentTaskEntityId?: string;
  attachmentFileIds?: string[];
  title: string;
}
