import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";
import {
  blockedTaskIds,
  clearedFilters,
  filterTasks,
  hasActiveFilters,
  isArchivedTask,
} from "@substrate/contracts/tasks/task-list";

import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { useTaskArchive } from "../archive/use-task-archive";
import { TaskBoard } from "../board/task-board";
import { TaskListRow, TaskStatusSheet, type TaskRowCues } from "./task-list-row";
import { TaskListToolbar } from "./task-list-toolbar";
import { useTaskListState } from "./use-task-list-state";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { ProjectDetail, ProjectTask } from "@/features/records/requests";
import { useTaskStatus } from "@/features/records/tasks/use-task-status";
import { TaskStatusIcon } from "@/features/records/ui/rows";
import { EmptyState } from "@/features/records/ui/states";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { Archive, ChevronRight, ListTodo, Plus, SearchX } from "lucide-react-native";

export type TaskListProps = {
  scope: QueryScope;
  detail: ProjectDetail;
  canEdit: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenTask: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onShowArchived: () => void;
};

/** The project's open tasks as status groups or a board, with the web's search, filters and sort. */
export function TaskList({
  scope,
  detail,
  canEdit,
  refreshing,
  onRefresh,
  onOpenTask,
  onCreate,
  onShowArchived,
}: TaskListProps) {
  const projectEntityId = detail.project.entityId;
  const { view, setView, filters, setFilters, collapsed, toggle } =
    useTaskListState(projectEntityId);
  const status = useTaskStatus(scope, projectEntityId);
  const archive = useTaskArchive(scope, projectEntityId);
  const [picking, setPicking] = useState<ProjectTask | null>(null);
  // Archived tasks have their own tab. They still name parents and block linked tasks.
  const liveTasks = detail.tasks.filter((task) => !isArchivedTask(task));
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const assignees = detail.actors.filter((actor) =>
    liveTasks.some((task) => task.assigneeActorEntityId === actor.entityId),
  );
  const filtered = hasActiveFilters(filters);
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const tasks = filterTasks(liveTasks, filters, blocked);
  const titlesById = new Map(detail.tasks.map((task) => [task.entityId, task.title] as const));
  const cues = (task: ProjectTask): TaskRowCues => ({
    assignee: task.assigneeActorEntityId ? actorsById.get(task.assigneeActorEntityId) : undefined,
    parentTitle: task.parentTaskEntityId ? titlesById.get(task.parentTaskEntityId) : undefined,
    blocked: blocked.has(task.entityId),
  });
  const changeStatus = (taskEntityId: string, next: TaskStatus) =>
    status.mutate({ taskEntityId, status: next });
  const handlers = canEdit
    ? { onStatusPress: setPicking, onStatusChange: changeStatus, onArchive: archive.archive }
    : {};
  const refresh = <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />;

  let body: ReactNode;
  if (filtered && !tasks.length)
    body = (
      <EmptyState
        icon={SearchX}
        title="No matching tasks"
        description="Try a different filter."
        action={
          <Button variant="outline" onPress={() => setFilters(clearedFilters(filters))}>
            <Text>Clear filters</Text>
          </Button>
        }
      />
    );
  else if (view === "board")
    body = (
      <TaskBoard
        tasks={tasks}
        cues={cues}
        onOpenTask={onOpenTask}
        onCreate={onCreate}
        onStatusPress={handlers.onStatusPress}
        onStatusChange={handlers.onStatusChange}
      />
    );
  else if (!liveTasks.length)
    body = <NoTasks detail={detail} onCreate={onCreate} onShowArchived={onShowArchived} />;
  else
    body = (
      <ScrollView refreshControl={refresh} contentContainerClassName="pb-6">
        {taskStatusValues.map((group) => {
          const rows = tasks.filter((task) => task.status === group);
          if (!rows.length) return null;
          const open = !collapsed[group];
          return (
            <Collapsible key={group} open={open}>
              <TaskGroupHeader
                status={group}
                count={rows.length}
                open={open}
                onToggle={() => toggle(group)}
                onCreate={onCreate}
              />
              <CollapsibleContent>
                {rows.map((task) => (
                  <TaskListRow
                    key={task.entityId}
                    task={task}
                    {...cues(task)}
                    onOpen={onOpenTask}
                    {...handlers}
                  />
                ))}
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </ScrollView>
    );

  return (
    <View className="flex-1" accessibilityLabel="Project tasks">
      <TaskListToolbar
        filters={filters}
        onChange={setFilters}
        assignees={assignees}
        filtered={filtered}
        shown={tasks.length}
        total={liveTasks.length}
        showFilters={liveTasks.length > 0}
        view={view}
        onViewChange={setView}
      />
      {body}
      {picking ? (
        <TaskStatusSheet
          task={picking}
          onChange={(next) => changeStatus(picking.entityId, next)}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}

function NoTasks({
  detail,
  onCreate,
  onShowArchived,
}: {
  detail: ProjectDetail;
  onCreate?: (status?: TaskStatus) => void;
  onShowArchived: () => void;
}) {
  const { archivedCount } = detail;
  const create = onCreate ? (
    <Button onPress={() => onCreate()}>
      <Icon as={Plus} className="size-4 text-primary-foreground" />
      <Text>New task</Text>
    </Button>
  ) : undefined;
  if (archivedCount)
    return (
      <EmptyState
        icon={Archive}
        title="No active tasks"
        description={`${archivedCount === 1 ? "The only task in this project is" : `All ${archivedCount} tasks in this project are`} archived.`}
        action={
          create ?? (
            <Button variant="outline" onPress={onShowArchived}>
              <Text>View archived tasks</Text>
            </Button>
          )
        }
      />
    );
  return (
    <EmptyState
      icon={ListTodo}
      title="No tasks yet"
      description={onCreate ? undefined : "Tasks appear here when a project editor creates them."}
      action={create}
    />
  );
}

function TaskGroupHeader({
  status,
  count,
  open,
  onToggle,
  onCreate,
}: {
  status: TaskStatus;
  count: number;
  open: boolean;
  onToggle: () => void;
  onCreate?: (status: TaskStatus) => void;
}) {
  const label = taskStatusLabels[status];
  return (
    <View className="h-9 flex-row items-center gap-1 border-b border-border bg-surface px-3">
      <Pressable
        role="button"
        pressScale={false}
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${count}`}
        onPress={onToggle}
        className="h-8 min-w-0 flex-1 flex-row items-center gap-1.5 rounded-md px-1.5"
      >
        <Icon
          as={ChevronRight}
          className={cn("size-3 text-muted-foreground", open && "rotate-90")}
        />
        <TaskStatusIcon status={status} />
        <Text className="text-sm font-medium" accessibilityRole="header">
          {label}
        </Text>
        <Text className="text-sm tabular-nums text-muted-foreground">{count}</Text>
      </Pressable>
      {onCreate ? (
        <Button
          variant="ghost"
          size="icon-xs"
          accessibilityLabel={`Add task to ${label}`}
          onPress={() => onCreate(status)}
        >
          <Icon as={Plus} />
        </Button>
      ) : null}
    </View>
  );
}
