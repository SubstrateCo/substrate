import { taskStatusLabels, taskStatusValues, type TaskPriority } from "@substrate/contracts/tasks";

import { TaskPriorityIcon } from "./task-priority-icon";
import { TaskStatusIcon } from "./task-status-icon";

export const taskPriorityLabels: Record<TaskPriority, string> = {
  none: "No priority",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export const taskPriorityOrder: readonly TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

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
