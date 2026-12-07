import { taskStatusLabels, taskStatusValues, type TaskPriority } from "@substrate/contracts/tasks";
import { taskPriorityOrder } from "@substrate/contracts/tasks/task-list";

import { TaskPriorityIcon } from "./task-priority-icon";
import { TaskStatusIcon } from "./task-status-icon";

export const taskPriorityLabels: Record<TaskPriority, string> = {
  none: "No priority",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export const taskStatusOptions = taskStatusValues.map((value) => ({
  value,
  label: taskStatusLabels[value],
  icon: <TaskStatusIcon status={value} />,
}));

export const taskPriorityOptions = taskPriorityOrder.map((value) => ({
  value,
  label: taskPriorityLabels[value],
  icon: <TaskPriorityIcon priority={value} />,
}));
