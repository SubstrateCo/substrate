import { useState, type ReactNode } from "react";

import type { ProjectDetail } from "../types";
import {
  taskFilterValue,
  withTaskFilterValue,
  type TaskFilterFieldId,
  type TaskFilters,
  type TaskSort,
} from "./task-filters";
import { TaskFilterLayout } from "./task-list-layout";
import {
  FilterBar,
  SortControl,
  type FilterField,
  type FilterOption,
  type SortOption,
} from "@/components/filters";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { actorIdentity } from "@/lib/actors/identity";
import { ListTodo, Search, UserRound } from "lucide-react";

const sortOptions: SortOption<TaskSort>[] = [
  { value: "default", label: "Task ID" },
  { value: "priority", label: "Priority" },
  { value: "dueDate", label: "Due date" },
  { value: "title", label: "Title" },
];

function taskFilterFields(
  assignees: ProjectDetail["actors"],
  assignee: TaskFilters["assignee"],
): FilterField<TaskFilterFieldId>[] {
  const actorOption = (actor: ProjectDetail["actors"][number]): FilterOption => ({
    value: actor.entityId,
    label: actor.name,
    icon: <ActorAvatar actor={actorIdentity(actor)} size="xs" />,
    group: actor.type === "agent" ? "Agents" : "People",
  });
  const former =
    assignee !== "any" &&
    assignee !== "unassigned" &&
    !assignees.some((actor) => actor.entityId === assignee);
  return [
    {
      id: "scope",
      label: "Scope",
      icon: ListTodo,
      kind: "option",
      options: [
        { value: "active", label: "Active" },
        { value: "blocked", label: "Blocked" },
      ],
    },
    {
      id: "assignee",
      label: "Assignee",
      icon: UserRound,
      kind: "option",
      options: [
        { value: "unassigned", label: "Unassigned", icon: <ActorAvatar actor={null} size="xs" /> },
        ...(former ? [{ value: assignee, label: "Former member" }] : []),
        ...assignees.filter((actor) => actor.type === "human").map(actorOption),
        ...assignees.filter((actor) => actor.type === "agent").map(actorOption),
      ],
    },
  ];
}

export function TaskListToolbar({
  filters,
  onChange,
  assignees,
  filtered,
  shown,
  total,
  viewControl,
}: {
  filters: TaskFilters;
  onChange: (filters: TaskFilters) => void;
  assignees: ProjectDetail["actors"];
  filtered: boolean;
  shown: number;
  total: number;
  viewControl?: ReactNode;
}) {
  const set = (patch: Partial<TaskFilters>) => onChange({ ...filters, ...patch });
  const mobile = useMediaQuery("(max-width: 767px)");
  const [searchOpen, setSearchOpen] = useState(false);
  return (
    <TaskFilterLayout toolbar>
      {mobile && !searchOpen && !filters.query ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Search tasks"
              onClick={() => setSearchOpen(true)}
            >
              <Search aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Search tasks</TooltipContent>
        </Tooltip>
      ) : (
        <Input
          className="w-full max-w-full @lg:w-72 @3xl:max-w-72 @3xl:min-w-40 @3xl:flex-1"
          type="search"
          aria-label="Search tasks"
          placeholder="Search tasks"
          value={filters.query}
          autoFocus={mobile && searchOpen}
          onChange={(event) => set({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Escape" && (filters.query || mobile)) {
              event.preventDefault();
              set({ query: "" });
              setSearchOpen(false);
            }
          }}
        />
      )}
      <div className="flex-1 py-0.5 @3xl:min-w-0 @3xl:flex-auto">
        <FilterBar
          fields={taskFilterFields(assignees, filters.assignee)}
          value={taskFilterValue(filters)}
          onValueChange={(value) => onChange(withTaskFilterValue(filters, value))}
          clearable={shown > 0}
        />
      </div>
      <div className="ml-auto flex h-8 shrink-0 items-center gap-2">
        {filtered && (
          <p role="status" className="text-xs text-muted-foreground tabular-nums">
            {shown} of {total}
          </p>
        )}
        <SortControl
          iconOnly={mobile}
          options={sortOptions}
          value={filters.sort}
          onValueChange={(sort) => set({ sort })}
        />
        {viewControl}
      </div>
    </TaskFilterLayout>
  );
}
