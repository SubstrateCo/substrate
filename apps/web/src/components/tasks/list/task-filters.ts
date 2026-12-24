import { taskTitle } from "../display-names";
import { taskPriorityOrder } from "../task-cues/task-options";
import type { Task } from "../types";
import type { FilterValue } from "@/components/filters";
import { isClosedTask } from "@/lib/tasks/task-status";

export const taskViews = ["list", "board"] as const;
export type TaskView = (typeof taskViews)[number];

export type TaskSort = "default" | "priority" | "dueDate" | "title";

export type TaskFilters = {
  query: string;
  assignee: string;
  labelIds: readonly string[];
  scope: "all" | "active" | "blocked";
  sort: TaskSort;
};

export const defaultTaskFilters: TaskFilters = {
  query: "",
  assignee: "any",
  labelIds: [],
  scope: "all",
  sort: "default",
};

export function hasActiveFilters(filters: TaskFilters) {
  return (
    !!filters.query.trim() ||
    filters.assignee !== "any" ||
    filters.scope !== "all" ||
    !!filters.labelIds.length
  );
}

export function clearedFilters(filters: TaskFilters): TaskFilters {
  return { ...filters, query: "", assignee: "any", scope: "all", labelIds: [] };
}

/** The filter choices keep actor order, and include only people assigned to a listed task. */
export function taskAssignees<T extends { entityId: string }>(
  actors: readonly T[],
  tasks: readonly Pick<Task, "assigneeActorEntityId">[],
) {
  const assigned = new Set(tasks.map((task) => task.assigneeActorEntityId));
  return actors.filter((actor) => assigned.has(actor.entityId));
}

export type TaskFilterFieldId = "scope" | "assignee" | "labels";

const scopes = ["active", "blocked"] as const;

export function taskFilterValue(filters: TaskFilters): FilterValue<TaskFilterFieldId> {
  const value: FilterValue<TaskFilterFieldId> = {};
  if (filters.scope !== "all") value.scope = { operator: "is", values: [filters.scope] };
  if (filters.assignee !== "any") value.assignee = { operator: "is", values: [filters.assignee] };
  if (filters.labelIds.length) value.labels = { operator: "is", values: filters.labelIds };
  return value;
}

export function withTaskFilterValue(
  filters: TaskFilters,
  value: FilterValue<TaskFilterFieldId>,
): TaskFilters {
  const scope = scopes.find((candidate) => candidate === value.scope?.values[0]) ?? "all";
  return {
    ...filters,
    scope,
    assignee: value.assignee?.values[0] ?? "any",
    labelIds: value.labels?.values ?? [],
  };
}

const titleOrder = new Intl.Collator(undefined, { sensitivity: "base" });
const comparers: Record<Exclude<TaskSort, "default">, (a: Task, b: Task) => number> = {
  priority: (a, b) => taskPriorityOrder.indexOf(a.priority) - taskPriorityOrder.indexOf(b.priority),
  dueDate: (a, b) => {
    if (a.dueDate === b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  },
  title: (a, b) => titleOrder.compare(a.title, b.title),
};

export function filterTasks(
  tasks: readonly Task[],
  filters: TaskFilters,
  blocked: ReadonlySet<string> = new Set(),
) {
  const query = filters.query.trim().toLocaleLowerCase();
  const labels = filters.labelIds.length ? new Set(filters.labelIds) : null;
  const matches = tasks.filter(
    (task) =>
      (!query || taskTitle(task).toLocaleLowerCase().includes(query)) &&
      (filters.scope === "all" || !isClosedTask(task)) &&
      (filters.scope !== "blocked" || blocked.has(task.entityId)) &&
      (!labels || task.labelIds?.some((id) => labels.has(id))) &&
      (filters.assignee === "any" ||
        (filters.assignee === "unassigned"
          ? !task.assigneeActorEntityId
          : task.assigneeActorEntityId === filters.assignee)),
  );
  return filters.sort === "default" ? matches : matches.sort(comparers[filters.sort]);
}
