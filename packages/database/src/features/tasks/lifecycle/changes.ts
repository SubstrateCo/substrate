import type { TaskActivityAction } from "@substrate/contracts/tasks/activity";

import type { ObjectChange } from "../../../core/objects/api";
import { prepareObjectPatch } from "../../../core/objects/changes";
import type { TaskFields } from "../contracts";
import { taskObject } from "../object";
import type { TaskRow } from "../record";

/**
 * The activity an update records, one entry per field whose value changes. `assignee_changed`
 * also sends the assignment notice.
 */
export function taskChanges(
  task: TaskRow,
  input: Partial<TaskFields>,
  descriptiveChanges?: readonly ObjectChange[],
) {
  const changes: TaskActivityAction[] = [];
  const descriptive =
    descriptiveChanges ??
    prepareObjectPatch(
      taskObject(task.organizationId),
      {
        title: task.title,
        description: task.description,
        priority: task.priority,
        dueDate: task.dueDate,
      },
      {
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueDate: input.dueDate,
      },
    ).changes;
  const changed = new Set(descriptive.map((change) => change.fieldId));
  if (input.status !== undefined && input.status !== task.status) changes.push("status_changed");
  if (
    input.assigneeActorEntityId !== undefined &&
    input.assigneeActorEntityId !== task.assigneeActorEntityId
  )
    changes.push("assignee_changed");
  if (changed.has("title")) changes.push("title_changed");
  if (changed.has("description")) changes.push("description_changed");
  if (changed.has("priority")) changes.push("priority_changed");
  if (changed.has("dueDate")) changes.push("due_date_changed");
  if (
    input.labelIds !== undefined &&
    (input.labelIds.length !== task.labelIds.length ||
      input.labelIds.some((id) => !task.labelIds.includes(id)))
  )
    changes.push("labels_changed");
  return changes;
}
