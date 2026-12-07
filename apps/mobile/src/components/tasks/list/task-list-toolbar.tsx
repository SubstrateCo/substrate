import {
  taskFilterScopes,
  type TaskFilters,
  type TaskSort,
  type TaskView,
} from "@substrate/contracts/tasks/task-list";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { FilterField } from "@/features/records/filters";
import type { ProjectActor } from "@/features/records/requests";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { PickerSheet } from "@/features/records/ui/sheet";
import { cn } from "@/lib/utils";
import { ArrowUpDown, Columns3, ListTodo, Search, UserRound, X } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";

const sortOptions: { value: TaskSort; label: string }[] = [
  { value: "default", label: "Task ID" },
  { value: "priority", label: "Priority" },
  { value: "dueDate", label: "Due date" },
  { value: "title", label: "Title" },
];

type FieldId = "scope" | "assignee";
type Value = Partial<Record<FieldId, readonly string[]>>;

/** Assignee values that name no one: every task, and tasks with no assignee. */
const anyone = new Set(["any", "unassigned"]);

function filterFields(assignees: ProjectActor[], assignee: string): FilterField<FieldId>[] {
  // A chosen assignee who left the project still shows, as the web filter does.
  const former = !anyone.has(assignee) && !assignees.some((actor) => actor.entityId === assignee);
  return [
    {
      id: "scope",
      label: "Scope",
      icon: ListTodo,
      options: [
        { value: "active", label: "Active" },
        { value: "blocked", label: "Blocked" },
      ],
    },
    {
      id: "assignee",
      label: "Assignee",
      icon: UserRound,
      options: [
        { value: "unassigned", label: "Unassigned" },
        ...(former ? [{ value: assignee, label: "Former member" }] : []),
        ...assignees.map((actor) => ({ value: actor.entityId, label: actor.name })),
      ],
    },
  ];
}

const toValue = (filters: TaskFilters): Value => ({
  ...(filters.scope !== "all" && { scope: [filters.scope] }),
  ...(filters.assignee !== "any" && { assignee: [filters.assignee] }),
});

const fromValue = (filters: TaskFilters, value: Value): TaskFilters => ({
  ...filters,
  scope: taskFilterScopes.find((scope) => scope === value.scope?.[0]) ?? "all",
  assignee: value.assignee?.[0] ?? "any",
});

/** Search, Scope and Assignee filters, "N of M", sort and the list or board switch. */
export function TaskListToolbar({
  filters,
  onChange,
  assignees,
  filtered,
  shown,
  total,
  showFilters,
  view,
  onViewChange,
}: {
  filters: TaskFilters;
  onChange: (filters: TaskFilters) => void;
  assignees: ProjectActor[];
  filtered: boolean;
  shown: number;
  total: number;
  showFilters: boolean;
  view: TaskView;
  onViewChange: (view: TaskView) => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [sorting, setSorting] = useState(false);
  const set = (patch: Partial<TaskFilters>) => onChange({ ...filters, ...patch });
  const viewToggle = <ViewToggle view={view} onChange={onViewChange} />;
  if (!showFilters)
    return (
      <View className="flex-row justify-end border-b border-border px-2 py-2">{viewToggle}</View>
    );
  const searching = searchOpen || !!filters.query;
  return (
    <View>
      {searching ? (
        <View className="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
          <Icon as={Search} className="size-4 text-muted-foreground" />
          <Input
            value={filters.query}
            onChangeText={(query) => set({ query })}
            placeholder="Search tasks"
            accessibilityLabel="Search tasks"
            autoFocus={searchOpen && !filters.query}
            autoCorrect={false}
            returnKeyType="search"
            className="h-9 flex-1 border-0 bg-transparent px-0 shadow-none dark:bg-transparent"
          />
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="Close search"
            onPress={() => {
              set({ query: "" });
              setSearchOpen(false);
            }}
          >
            <Icon as={X} className="size-4 text-muted-foreground" />
          </Button>
        </View>
      ) : null}
      <FilterBar
        label="Task filters"
        fields={filterFields(assignees, filters.assignee)}
        value={toValue(filters)}
        onChange={(value) => onChange(fromValue(filters, value))}
        leading={
          searching ? undefined : (
            <Button
              variant="ghost"
              size="icon-lg"
              accessibilityLabel="Search tasks"
              onPress={() => setSearchOpen(true)}
            >
              <Icon as={Search} className="size-4 text-foreground" />
            </Button>
          )
        }
        trailing={
          <View className="flex-row items-center gap-1 pr-2">
            {filtered ? (
              <Text
                accessibilityRole="text"
                accessibilityLiveRegion="polite"
                className="text-xs tabular-nums text-muted-foreground"
              >
                {shown} of {total}
              </Text>
            ) : null}
            <Button
              variant="ghost"
              size="icon-lg"
              accessibilityLabel={`Sort by ${sortOptions.find((option) => option.value === filters.sort)?.label}`}
              onPress={() => setSorting(true)}
            >
              <Icon as={ArrowUpDown} className="size-4 text-foreground" />
            </Button>
            {viewToggle}
          </View>
        }
      />
      {sorting ? (
        <PickerSheet
          title="Sort by"
          value={filters.sort}
          choices={sortOptions}
          onSelect={(sort) => set({ sort })}
          onClose={() => setSorting(false)}
        />
      ) : null}
    </View>
  );
}

const views: { value: TaskView; label: string; icon: LucideIcon }[] = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
];

/** The web's icon-only "Task view" segmented control on a phone. */
function ViewToggle({ view, onChange }: { view: TaskView; onChange: (view: TaskView) => void }) {
  return (
    <View
      role="tablist"
      accessibilityLabel="Task view"
      className="flex-row rounded-lg bg-muted p-0.5"
    >
      {views.map((option) => {
        const active = option.value === view;
        return (
          <Pressable
            key={option.value}
            role="tab"
            pressScale={false}
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (active) return;
              haptic("selection");
              onChange(option.value);
            }}
            // Only colours change with the choice: a class that adds a shadow on press makes
            // NativeWind swap the component, which loses the navigation context.
            className={cn(
              "h-8 w-9 items-center justify-center rounded-md border",
              active ? "border-border bg-background" : "border-transparent",
            )}
          >
            <Icon
              as={option.icon}
              className={cn("size-4", active ? "text-foreground" : "text-muted-foreground")}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
