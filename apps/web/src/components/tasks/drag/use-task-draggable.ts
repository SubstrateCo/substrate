import type { TaskStatus } from "@substrate/contracts/tasks";

import type { Task } from "../types";
import { useDraggable } from "@dnd-kit/core";

/** A task drags to a new status only when its status can change and no change is pending. */
export function useTaskDraggable({
  task,
  onStatusChange,
  statusPending,
}: {
  task: Task;
  onStatusChange?: (status: TaskStatus) => void;
  statusPending: boolean;
}) {
  return useDraggable({
    id: task.entityId,
    disabled: !onStatusChange || statusPending,
  });
}
