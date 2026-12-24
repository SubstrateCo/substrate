import { taskCapabilities } from "@substrate/contracts/access/capabilities";

import type { FocusWork } from "./inbox-model";
import {
  configuredTask,
  quickCompletion,
  taskStateWrite,
} from "@/components/tasks/configured/task-runtime";
import type { TaskInspectorDetail } from "@/components/tasks/detail/task-detail";
import { isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";

export function focusCompletion(
  work: Pick<FocusWork, "entityId" | "location">,
  detail: TaskInspectorDetail,
) {
  if (detail.project.entityId !== work.location) return;
  const task = detail.tasks.find((row) => row.entityId === work.entityId);
  if (!task || isClosedTask(task) || task.assigneeActorEntityId !== detail.currentActorEntityId)
    return;
  if (
    !taskCapabilities({
      level: detail.level,
      archived: isArchivedTask(task),
      projectArchived: !!detail.project.archivedAt,
    }).canEdit
  )
    return;
  if (!configuredTask(task.variants))
    return { taskEntityId: task.entityId, status: "completed" as const };
  const target = quickCompletion(task);
  const variant = target && taskStateWrite(task, target.id);
  if (variant) return { taskEntityId: task.entityId, variant };
}
