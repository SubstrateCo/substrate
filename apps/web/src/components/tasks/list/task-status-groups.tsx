import { taskStatusValues } from "@substrate/contracts/tasks";

import type { ComponentType } from "react";

import type { Task } from "../types";
import type { TaskItemProps, TaskRowsProps } from "./task-list-item";

export function taskStatusGroups(
  tasks: Task[],
  { cues, selectedId, onSelect, onStatusChange, statusPending, pendingTaskId }: TaskRowsProps,
  Item: ComponentType<TaskItemProps>,
) {
  const groups = Object.groupBy(tasks, (task) => task.status);
  return taskStatusValues.map((status) => ({
    status,
    rows: (groups[status] ?? []).map((task) => (
      <Item
        key={task.entityId}
        task={task}
        {...cues(task)}
        selected={task.entityId === selectedId}
        onSelect={onSelect}
        onStatusChange={onStatusChange}
        statusPending={
          pendingTaskId !== undefined ? pendingTaskId === task.entityId : statusPending
        }
      />
    )),
  }));
}
