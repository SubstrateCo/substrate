import type { TaskStatus } from "@substrate/contracts/tasks";
import {
  defaultTaskFilters,
  type TaskFilters,
  type TaskView,
} from "@substrate/contracts/tasks/task-list";

import { useState } from "react";

type ListState = {
  view: TaskView;
  filters: TaskFilters;
  collapsed: Partial<Record<TaskStatus, boolean>>;
};

// The web keeps a project's view and filters in its URL and folded groups on the device. Here they
// last for the app session, so going back to a project finds it as it was left.
const remembered = new Map<string, ListState>();
const initial: ListState = { view: "list", filters: defaultTaskFilters, collapsed: {} };

export function useTaskListState(projectEntityId: string) {
  const [state, setState] = useState(() => remembered.get(projectEntityId) ?? initial);
  const update = (patch: Partial<ListState>) =>
    setState((current) => {
      const next = { ...current, ...patch };
      remembered.set(projectEntityId, next);
      return next;
    });
  return {
    ...state,
    setView: (view: TaskView) => update({ view }),
    setFilters: (filters: TaskFilters) => update({ filters }),
    toggle: (status: TaskStatus) =>
      update({ collapsed: { ...state.collapsed, [status]: !state.collapsed[status] } }),
  };
}
