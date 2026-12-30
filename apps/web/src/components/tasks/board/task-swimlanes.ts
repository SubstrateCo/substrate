import type { WorkspaceLabel } from "@substrate/contracts/labels";

import { taskPriorityLabels, taskPriorityOrder } from "../task-cues/task-options";
import type { ProjectDetail, Task } from "../types";

export const taskSwimlaneOptions = [
  { value: "none", label: "None" },
  { value: "label", label: "Label" },
  { value: "assignee", label: "Assignee" },
  { value: "priority", label: "Priority" },
] as const;

export type TaskSwimlane = (typeof taskSwimlaneOptions)[number]["value"];
export type TaskLane = { id: string; name: string; tasks: Task[] };

export function taskSwimlanes(
  tasks: Task[],
  grouping: TaskSwimlane,
  labels: readonly WorkspaceLabel[],
  actors: ProjectDetail["actors"],
): TaskLane[] {
  if (
    grouping === "none" ||
    !tasks.length ||
    (grouping === "priority" && !tasks.every((task) => taskPriorityOrder.includes(task.priority)))
  )
    return [{ id: "all", name: "All tasks", tasks }];
  const lanes = new Map<string, TaskLane>();
  const names = new Map(
    grouping === "label"
      ? labels.map((label) => [label.id, label.name])
      : actors.map((actor) => [actor.entityId, actor.name]),
  );
  for (const task of tasks) {
    let keys: readonly string[];
    if (grouping === "label") {
      const visible = task.labelIds?.filter((id) => names.has(id));
      keys = visible?.length ? visible : ["unlabeled"];
    } else if (grouping === "assignee") keys = [task.assigneeActorEntityId ?? "unassigned"];
    else keys = [task.priority];
    for (const id of new Set(keys)) {
      let lane = lanes.get(id);
      if (!lane) {
        let name: string;
        if (grouping === "priority") name = taskPriorityLabels[task.priority];
        else if (grouping === "label")
          name = names.get(id) ?? (id === "unlabeled" ? "No label" : "Unknown label");
        else name = names.get(id) ?? (id === "unassigned" ? "Unassigned" : "Former member");
        lane = { id, name, tasks: [] };
        lanes.set(id, lane);
      }
      lane.tasks.push(task);
    }
  }
  return [...lanes.values()].sort((a, b) =>
    grouping === "priority"
      ? taskPriorityOrder.findIndex((priority) => priority === a.id) -
        taskPriorityOrder.findIndex((priority) => priority === b.id)
      : a.name.localeCompare(b.name),
  );
}
