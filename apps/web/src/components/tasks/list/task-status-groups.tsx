import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";

import type { ComponentType } from "react";

import { taskSwimlanes } from "../board/task-swimlanes";
import { configuredTask } from "../configured/task-runtime";
import type { ProjectDetail, Task } from "../types";
import type { TaskItemProps, TaskRowsProps } from "./task-list-item";
import type { TaskGrouping } from "./task-view-options";

export function taskStatusGroups(
  tasks: Task[],
  {
    display,
    cues,
    selectedId,
    onSelect,
    onStatusChange,
    statusPending,
    pendingTaskId,
  }: TaskRowsProps,
  Item: ComponentType<TaskItemProps>,
  grouping: Exclude<TaskGrouping, "type"> = "state",
  actors: ProjectDetail["actors"] = [],
) {
  const groups =
    display.status && grouping === "state"
      ? Object.groupBy(tasks, (task) => task.status)
      : undefined;
  const sections =
    groups && Object.keys(groups).every((key) => taskStatusValues.some((status) => status === key))
      ? taskStatusValues.map((status) => ({
          id: status,
          name: taskStatusLabels[status],
          status,
          tasks: groups[status] ?? [],
        }))
      : taskSwimlanes(tasks, grouping === "state" ? "none" : grouping, [], actors).map((group) => ({
          ...group,
          status: undefined,
        }));
  return sections.map(({ id, name, status, tasks }) => ({
    id,
    name,
    status,
    rows: tasks.map((task) => (
      <Item
        key={task.entityId}
        task={task}
        display={display}
        {...cues(task)}
        selected={task.entityId === selectedId}
        onSelect={onSelect}
        onStatusChange={
          display.status && !configuredTask(task.variants) ? onStatusChange : undefined
        }
        dragDisabled={!status || configuredTask(task.variants)}
        statusPending={
          pendingTaskId !== undefined ? pendingTaskId === task.entityId : statusPending
        }
      />
    )),
  }));
}
