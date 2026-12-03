import { useNavigate, useSearch } from "@tanstack/react-router";

import { defaultTaskFilters, type TaskFilters, type TaskView } from "./task-filters";

/** The task view and filters kept in the tasks URL. Defaults stay out of the URL. */
export function useTaskListSearch() {
  const search = useSearch({ from: "/_authenticated/_frame/_workspace/tasks/" });
  const navigate = useNavigate({ from: "/tasks/" });
  const replace = (next: Partial<typeof search>) =>
    void navigate({
      to: "/tasks",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  const filters: TaskFilters = {
    query: search.search ?? defaultTaskFilters.query,
    assignee: search.assignee ?? defaultTaskFilters.assignee,
    scope: search.show ?? defaultTaskFilters.scope,
    sort: search.order ?? defaultTaskFilters.sort,
  };
  return {
    view: search.layout ?? "list",
    filters,
    onViewChange: (view: TaskView) => replace({ layout: view === "list" ? undefined : view }),
    onFiltersChange: (next: TaskFilters) =>
      replace({
        search: next.query || undefined,
        assignee: next.assignee === defaultTaskFilters.assignee ? undefined : next.assignee,
        show: next.scope === "all" ? undefined : next.scope,
        order: next.sort === "default" ? undefined : next.sort,
      }),
  };
}
