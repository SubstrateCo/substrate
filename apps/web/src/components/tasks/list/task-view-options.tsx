import type { WorkspaceLabel } from "@substrate/contracts/labels";
import { taskStatusValues } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { taskSwimlaneOptions, type TaskSwimlane } from "../board/task-swimlanes";
import { taskPriorityOrder } from "../task-cues/task-options";
import type { TaskDisplayFields } from "../task-fields";
import type { Task } from "../types";
import type { TaskFilters, TaskView } from "./task-filters";
import { ViewOptionControl } from "@/components/filters";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { Columns3, ListTodo, Rows3 } from "lucide-react";

export const taskViews = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

const groupingOptions = [
  { value: "state", label: "Status" },
  { value: "type", label: "Type" },
  { value: "assignee", label: "Assignee" },
  { value: "priority", label: "Priority" },
  { value: "none", label: "None" },
] as const;
export type TaskGrouping = (typeof groupingOptions)[number]["value"];

export function taskViewOptions(
  tasks: readonly Partial<Task>[],
  labels: readonly WorkspaceLabel[],
  filters: TaskFilters,
  grouping: TaskGrouping,
  lane: TaskSwimlane,
  display: TaskDisplayFields,
  catalog?: ProjectTaskConfiguration["catalog"],
) {
  const status =
    display.status && tasks.every((task) => task.status && taskStatusValues.includes(task.status));
  const available = {
    state: catalog
      ? display.status && catalog.lifecycles.some((lifecycle) => lifecycle.states.length > 0)
      : status,
    type: (catalog?.variants.length ?? 0) > 1,
    assignee: display.assignee,
    priority:
      display.priority &&
      tasks.every((task) => task.priority && taskPriorityOrder.includes(task.priority)),
    label: !!labels.length,
    none: true,
    dueDate: display.dueDate,
    title: tasks.every((task) => !!task.title),
    default: true,
  };
  const groupBy = available[grouping] ? grouping : "none";
  const lanes = taskSwimlaneOptions.filter(
    ({ value }) => available[value] && (value === "none" || value !== groupBy),
  );
  const resolved: TaskFilters = {
    ...filters,
    assignee:
      available.assignee &&
      (filters.assignee === "unassigned" ||
        tasks.some((task) => task.assigneeActorEntityId === filters.assignee))
        ? filters.assignee
        : "any",
    labelIds: filters.labelIds.filter((id) => labels.some((label) => label.id === id)),
    scope: status ? filters.scope : "all",
    sort: available[filters.sort] ? filters.sort : "default",
  };
  return {
    groupBy,
    groups: groupingOptions.filter(({ value }) => available[value]),
    swimlane: lanes.find((option) => option.value === lane)?.value ?? "none",
    lanes,
    filters: resolved,
    fields: { ...available, scope: status, labels: true },
  };
}

export function useTaskViewOptions(
  view: TaskView,
  tasks: Task[],
  labels: readonly WorkspaceLabel[],
  filters: TaskFilters,
  display: TaskDisplayFields,
  catalog?: ProjectTaskConfiguration["catalog"],
) {
  const preference = preferences.taskGrouping(view);
  const options = taskViewOptions(
    tasks,
    labels,
    filters,
    usePreference(preference),
    usePreference(preferences.taskSwimlane),
    display,
    catalog,
  );
  const mobile = !useMinWidth("md");
  return {
    ...options,
    controls: (
      <>
        <ViewOptionControl
          label={view === "board" ? "Columns" : "Group by"}
          icon={view === "board" ? Columns3 : Rows3}
          options={options.groups}
          value={options.groupBy}
          onValueChange={preference.write}
          iconOnly={mobile}
        />
        {view === "board" && options.lanes.length > 1 && (
          <ViewOptionControl
            label="Swimlanes"
            icon={Rows3}
            options={options.lanes}
            value={options.swimlane}
            onValueChange={preferences.taskSwimlane.write}
            iconOnly={mobile}
          />
        )}
      </>
    ),
  };
}
