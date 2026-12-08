import type { TaskActivityAction } from "@substrate/contracts/tasks/activity";

import type { TaskFields } from "../contracts";
import type { TaskRow } from "../record";

/**
 * The activity an update records, one entry per field whose value changes. `assignee_changed`
 * also sends the assignment notice.
 */
export function taskChanges(task: TaskRow, input: Partial<TaskFields>) {
  const changes: TaskActivityAction[] = [];
  if (input.status !== undefined && input.status !== task.status) changes.push("status_changed");
  if (
    input.assigneeActorEntityId !== undefined &&
    input.assigneeActorEntityId !== task.assigneeActorEntityId
  )
    changes.push("assignee_changed");
  if (input.title !== undefined && input.title.trim() !== task.title) changes.push("title_changed");
  if (input.description !== undefined && input.description !== task.description)
    changes.push("description_changed");
  if (input.priority !== undefined && input.priority !== task.priority)
    changes.push("priority_changed");
  if (input.dueDate !== undefined && input.dueDate !== task.dueDate)
    changes.push("due_date_changed");
  if (
    input.labelIds !== undefined &&
    (input.labelIds.length !== task.labelIds.length ||
      input.labelIds.some((id) => !task.labelIds.includes(id)))
  )
    changes.push("labels_changed");
  return changes;
}
