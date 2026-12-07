import { taskFilterScopes, type TaskFilters } from "@substrate/contracts/tasks/task-list";

import type { FilterValue } from "@/components/filters";

export type TaskFilterFieldId = "scope" | "assignee";

export function taskFilterValue(filters: TaskFilters): FilterValue<TaskFilterFieldId> {
  const value: FilterValue<TaskFilterFieldId> = {};
  if (filters.scope !== "all") value.scope = { operator: "is", values: [filters.scope] };
  if (filters.assignee !== "any") value.assignee = { operator: "is", values: [filters.assignee] };
  return value;
}

export function withTaskFilterValue(
  filters: TaskFilters,
  value: FilterValue<TaskFilterFieldId>,
): TaskFilters {
  const scope = taskFilterScopes.find((candidate) => candidate === value.scope?.values[0]) ?? "all";
  return { ...filters, scope, assignee: value.assignee?.values[0] ?? "any" };
}
