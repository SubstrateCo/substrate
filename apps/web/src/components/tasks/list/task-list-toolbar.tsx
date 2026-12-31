import type { WorkspaceLabel } from "@substrate/contracts/labels";

import { useState, type CSSProperties, type ReactNode } from "react";

import type { ProjectDetail } from "../types";
import {
  taskFilterValue,
  withTaskFilterValue,
  type TaskFilterFieldId,
  type TaskFilters,
  type TaskSort,
} from "./task-filters";
import { IconAction } from "@/components/feedback/actions/icon-action";
import {
  FilterBar,
  SortControl,
  type FilterField,
  type FilterValue,
  type SortOption,
} from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { Input } from "@/components/ui/input";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { ListTodo, Search, Tag, UserRound } from "lucide-react";

const sortOptions: SortOption<TaskSort>[] = [
  { value: "default", label: "Task ID" },
  { value: "priority", label: "Priority" },
  { value: "dueDate", label: "Due date" },
  { value: "title", label: "Title" },
];

function taskFilterFields(
  assignees: ProjectDetail["actors"],
  assignee: TaskFilters["assignee"],
  labels: readonly WorkspaceLabel[],
): FilterField<TaskFilterFieldId>[] {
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
      id: "labels",
      label: "Labels",
      icon: Tag,
      kind: "option",
      multiple: true,
      pluralLabel: "labels",
      emptyLabel: "Create labels in organization settings",
      options: labels.map((label) => {
        const style: CSSProperties & { "--label-color": string } = { "--label-color": label.color };
        return {
          value: label.id,
          label: label.name,
          icon: (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-(--label-color)"
              style={style}
            />
          ),
        };
      }),
    },
    {
      id: "assignee",
      label: "Assignee",
      icon: UserRound,
      kind: "option",
      options: [
        { value: "unassigned", label: "Unassigned", icon: <ActorAvatar actor={null} size="xs" /> },
        ...(former ? [{ value: assignee, label: "Former member" }] : []),
        ...actorFilterOptions(assignees),
      ],
    },
  ];
}

export function TaskListToolbar({
  filters,
  onChange,
  assignees,
  labels,
  filtered,
  shown,
  total,
  viewControl,
  configurationFilters,
  fields,
}: {
  fields?: Record<TaskFilterFieldId | TaskSort, boolean>;
  filters: TaskFilters;
  onChange: (filters: TaskFilters) => void;
  assignees: ProjectDetail["actors"];
  labels: readonly WorkspaceLabel[];
  filtered: boolean;
  shown: number;
  total: number;
  viewControl: ReactNode;
  configurationFilters?: {
    fields: readonly FilterField<"type" | "state">[];
    value: FilterValue<"type" | "state">;
    onChange: (value: FilterValue<"type" | "state">) => void;
  };
}) {
  const set = (patch: Partial<Pick<TaskFilters, "query" | "sort">>) =>
    onChange({ ...filters, ...patch });
  const mobile = !useMinWidth("md");
  const [searchOpen, setSearchOpen] = useState(false);
  return (
    <PageToolbar variant="pane" label="Task filters">
      {mobile && !searchOpen && !filters.query ? (
        <IconAction label="Search tasks" onClick={() => setSearchOpen(true)}>
          <Search aria-hidden="true" />
        </IconAction>
      ) : (
        <div className="flex w-full max-w-full min-w-0 @lg:w-72 @3xl:max-w-72 @3xl:min-w-40 @3xl:flex-1">
          <Input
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
        </div>
      )}
      <div className="flex-1 py-0.5 @3xl:min-w-0 @3xl:flex-auto">
        <FilterBar<TaskFilterFieldId | "type" | "state">
          fields={[
            ...taskFilterFields(assignees, filters.assignee, labels).filter(
              (field) => !fields || fields[field.id],
            ),
            ...(configurationFilters?.fields ?? []),
          ]}
          value={{ ...taskFilterValue(filters), ...configurationFilters?.value }}
          onValueChange={(value) => {
            onChange(withTaskFilterValue(filters, value));
            const configured: FilterValue<"type" | "state"> = {};
            if (value.type) configured.type = value.type;
            if (value.state) configured.state = value.state;
            configurationFilters?.onChange(configured);
          }}
          clearable={shown > 0 || !!configurationFilters}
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
          options={sortOptions.filter((option) => !fields || fields[option.value])}
          value={filters.sort}
          onValueChange={(sort) => set({ sort })}
        />
        {viewControl}
      </div>
    </PageToolbar>
  );
}
