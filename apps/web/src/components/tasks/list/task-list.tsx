import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { useNavigate, useSearch } from "@tanstack/react-router";

import { memo, useId, type ReactNode } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { TaskBoard } from "../board/task-board";
import { TaskSwimlaneControl } from "../board/task-swimlane-control";
import type { TaskSwimlane } from "../board/task-swimlanes";
import { TaskStatusDrag } from "../drag/task-status-drag";
import { blockedTaskIds } from "../links/task-relations";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { ProjectDetail, Task } from "../types";
import {
  clearedFilters,
  defaultTaskFilters,
  filterTasks,
  hasActiveFilters,
  type TaskFilters,
  type TaskView,
} from "./task-filters";
import { TaskListItem, TaskListRowPreview, type TaskItemProps } from "./task-list-item";
import { TaskFilterLayout, TaskGroupHeaderLayout } from "./task-list-layout";
import { TaskListToolbar } from "./task-list-toolbar";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageBody } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useLatestCallback } from "@/hooks/use-latest-callback";
import { useMediaQuery } from "@/hooks/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { useTaskIntent } from "@/queries/tasks/use-task-intent";
import { useDndContext, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { Archive, ChevronRight, Columns3, ListTodo, Plus, SearchX } from "lucide-react";
import { toast } from "sonner";

type TaskCues = (task: Task) => {
  labels: ProjectDetail["project"]["taskLabels"];
  assignee: ProjectDetail["actors"][number] | undefined;
  parentTitle: string | undefined;
  blocked: boolean;
};

const viewOptions = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

/** The task view and filters kept in the tasks URL. Defaults stay out of the URL. */
function useTaskListSearch() {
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
    labelIds: search.taskLabelIds ?? defaultTaskFilters.labelIds,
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
        taskLabelIds: next.labelIds.length ? [...next.labelIds] : undefined,
        show: next.scope === "all" ? undefined : next.scope,
        order: next.sort === "default" ? undefined : next.sort,
      }),
  };
}

export function TaskList({
  detail,
  canEdit,
  selectedId,
  onSelect,
  onCreate,
  onShowArchived,
}: {
  detail: ProjectDetail;
  canEdit: boolean;
  /** Opens the Archived tab from the empty state when every task is archived. */
  onShowArchived?: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const intent = useTaskIntent(organizationId);
  const { view, filters, onViewChange, onFiltersChange } = useTaskListSearch();
  const swimlane = usePreference(preferences.taskSwimlane);
  const update = useTaskUpdate(organizationId, detail.project.entityId);
  const statusPending = update.isPending;
  const mobile = useMediaQuery("(max-width: 767px)");
  const viewControl = (
    <>
      {view === "board" && (
        <TaskSwimlaneControl
          value={swimlane}
          onChange={preferences.taskSwimlane.write}
          iconOnly={mobile}
        />
      )}
      <SegmentedControl
        aria-label="Task view"
        value={view}
        options={viewOptions}
        iconOnly={mobile}
        onValueChange={onViewChange}
      />
    </>
  );
  const sections = preferences.taskSections(detail.project.entityId);
  const collapsed = usePreference(sections);
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const tasksById = new Map(detail.tasks.map((task) => [task.entityId, task] as const));
  const parentTitles = new Map(
    [...detail.archivedParents, ...detail.tasks].map((task) => [task.entityId, task.title]),
  );
  // Archived tasks have their own tab and read. They still name parents and block linked tasks.
  const liveTasks = detail.tasks.filter((task) => !isArchivedTask(task));
  const { archivedCount } = detail;
  const assignees = detail.actors.filter((actor) =>
    liveTasks.some((task) => task.assigneeActorEntityId === actor.entityId),
  );
  const filtered = hasActiveFilters(filters);
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const tasks = filterTasks(liveTasks, filters, blocked);
  const cues: TaskCues = (task) => ({
    labels: detail.project.taskLabels,
    assignee: task.assigneeActorEntityId ? actorsById.get(task.assigneeActorEntityId) : undefined,
    parentTitle: task.parentTaskEntityId ? parentTitles.get(task.parentTaskEntityId) : undefined,
    blocked: blocked.has(task.entityId),
  });
  const onStatusChange = canEdit
    ? (taskId: string, status: TaskStatus) => {
        const task = tasksById.get(taskId);
        if (task)
          update.mutate(
            {
              taskEntityId: task.entityId,
              status,
            },
            { onError: () => toast.error("Couldn't change the status. It was set back.") },
          );
      }
    : undefined;
  // Stable handlers, so a task change re-renders only that task's memoised row or card.
  const changeStatus = useLatestCallback((taskId: string, status: TaskStatus) =>
    onStatusChange?.(taskId, status),
  );
  const select = useLatestCallback(onSelect);
  return (
    <section
      {...intent}
      aria-label="Project tasks"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody
        variant="pane"
        scroll={view === "list" ? "body" : "content"}
        header={
          liveTasks.length ? (
            <TaskListToolbar
              filters={filters}
              onChange={onFiltersChange}
              assignees={assignees}
              labels={detail.project.taskLabels}
              filtered={filtered}
              shown={tasks.length}
              total={liveTasks.length}
              viewControl={viewControl}
            />
          ) : (
            <TaskFilterLayout>
              <div className="ml-auto">{viewControl}</div>
            </TaskFilterLayout>
          )
        }
      >
        <TaskListBody
          view={view}
          swimlane={swimlane}
          labels={detail.project.taskLabels}
          actors={detail.actors}
          empty={!liveTasks.length}
          archivedCount={archivedCount}
          onShowArchived={onShowArchived}
          noMatches={filtered && !tasks.length}
          tasks={tasks}
          cues={cues}
          selectedId={selectedId}
          onSelect={select}
          onCreate={onCreate}
          onStatusChange={onStatusChange && changeStatus}
          statusPending={statusPending}
          collapsed={collapsed}
          onToggle={(status, collapse) => sections.write({ ...collapsed, [status]: collapse })}
          onClearFilters={() => onFiltersChange(clearedFilters(filters))}
        />
      </PageBody>
    </section>
  );
}

function TaskListBody({
  view,
  swimlane,
  labels,
  actors,
  empty,
  archivedCount,
  onShowArchived,
  noMatches,
  tasks,
  onClearFilters,
  onCreate,
  collapsed,
  onToggle,
  ...rows
}: TaskStatusGroupsProps & {
  view: "list" | "board";
  swimlane: TaskSwimlane;
  labels: ProjectDetail["project"]["taskLabels"];
  actors: ProjectDetail["actors"];
  empty: boolean;
  archivedCount: number;
  onShowArchived?: () => void;
  noMatches: boolean;
  onClearFilters: () => void;
}) {
  if (noMatches)
    return (
      <ContentNotice
        icon={SearchX}
        title="No matching tasks"
        description="Try a different filter."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    );
  if (view === "board")
    return (
      <TaskBoard
        tasks={tasks}
        onCreate={onCreate}
        swimlane={swimlane}
        labels={labels}
        actors={actors}
        {...rows}
      />
    );
  if (empty && archivedCount)
    return (
      <ContentNotice
        icon={Archive}
        title="No active tasks"
        description={`${archivedCount === 1 ? "The only task in this project is" : `All ${archivedCount} tasks in this project are`} archived.`}
        action={
          onCreate ? (
            <Button onClick={() => onCreate()}>
              <Plus aria-hidden />
              New task
            </Button>
          ) : (
            onShowArchived && (
              <Button variant="outline" onClick={onShowArchived}>
                View archived tasks
              </Button>
            )
          )
        }
      />
    );
  if (empty)
    return (
      <ContentNotice
        icon={ListTodo}
        title="No tasks yet"
        description={onCreate ? undefined : "Tasks appear here when a project editor creates them."}
        action={
          onCreate && (
            <Button onClick={() => onCreate()}>
              <Plus aria-hidden />
              New task
            </Button>
          )
        }
      />
    );
  return (
    <TaskStatusDrag
      tasks={tasks}
      statusPending={rows.statusPending}
      onStatusChange={rows.onStatusChange}
      vertical
      renderOverlay={(task) => (
        <TaskListRowPreview
          task={task}
          status={task.status}
          assignee={rows.cues(task).assignee}
          variant="lifted"
        />
      )}
    >
      <TaskStatusGroupRows
        tasks={tasks}
        onCreate={onCreate}
        collapsed={collapsed}
        onToggle={onToggle}
        {...rows}
      />
    </TaskStatusDrag>
  );
}

type TaskStatusGroupsProps = {
  tasks: Task[];
  cues: TaskCues;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  statusPending: boolean;
  collapsed: Partial<Record<TaskStatus, boolean>>;
  onToggle: (status: TaskStatus, collapse: boolean) => void;
};

/**
 * One task row. It takes the task's own values and the list's stable handlers, so a change to
 * another task, such as a patched row, does not render it again.
 */
const TaskListRow = memo(function TaskListRow({
  task,
  onSelect,
  onStatusChange,
  ...row
}: Omit<TaskItemProps, "onSelect" | "onStatusChange"> & {
  onSelect: (id: string) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
}) {
  return (
    <TaskListItem
      {...row}
      task={task}
      onSelect={() => onSelect(task.entityId)}
      onStatusChange={onStatusChange && ((next) => onStatusChange(task.entityId, next))}
    />
  );
});

function TaskStatusGroupRows({
  tasks,
  cues,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  statusPending,
  collapsed,
  onToggle,
}: TaskStatusGroupsProps) {
  const listId = useId();
  // While a task is dragged, show every status so it can move into an empty one.
  const dnd = useDndContext();
  const dragging = Boolean(dnd.active);
  const dragged = tasks.find((task) => task.entityId === dnd.active?.id);
  const targetStatus = taskStatusValues.find(
    (status) => status === dnd.over?.id && status !== dragged?.status,
  );
  const tasksByStatus = Object.groupBy(tasks, (task) => task.status);
  return (
    <div className="pb-6">
      {taskStatusValues.map((status) => {
        const rows = tasksByStatus[status];
        const open = !collapsed[status];
        // Empty groups fold open while a task is dragged, so the rows below glide down. The
        // drop targets are measured again once a fold ends, as it moves every group below.
        return (
          <Collapsible key={status} open={Boolean(rows) || dragging}>
            <CollapsibleContent onAnimationEnd={() => dnd.measureDroppableContainers([])}>
              <TaskStatusGroup
                id={`${listId}-${status}`}
                status={status}
                count={rows?.length ?? 0}
                open={open}
                onToggle={() => onToggle(status, open)}
                onCreate={onCreate}
                dropDisabled={!onStatusChange || statusPending}
                source={status === dragged?.status}
              >
                {rows?.map((task) => (
                  <TaskListRow
                    key={task.entityId}
                    task={task}
                    {...cues(task)}
                    selected={task.entityId === selectedId}
                    statusPending={statusPending}
                    onSelect={onSelect}
                    onStatusChange={onStatusChange}
                  />
                ))}
                {/* A slot folds open where the dragged row will land. It goes at once on
                    drop, as the moved row takes its place. */}
                {dragged && (
                  <li role="presentation">
                    <Collapsible open={status === targetStatus}>
                      <CollapsibleContent>
                        <TaskListRowPreview
                          task={dragged}
                          status={status}
                          assignee={cues(dragged).assignee}
                          variant="slot"
                        />
                      </CollapsibleContent>
                    </Collapsible>
                  </li>
                )}
              </TaskStatusGroup>
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </div>
  );
}

function TaskStatusGroup({
  id,
  status,
  count,
  open,
  onToggle,
  onCreate,
  dropDisabled,
  source,
  children,
}: {
  id: string;
  status: TaskStatus;
  count: number;
  open: boolean;
  onToggle: () => void;
  onCreate?: (status: TaskStatus) => void;
  dropDisabled: boolean;
  /** The dragged task is already here, so a drop changes nothing and the group stays plain. */
  source: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status, disabled: dropDisabled });
  const label = taskStatusLabels[status];
  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-labelledby={`${id}-label`}
      className={cn(isOver && !source && "bg-row-highlight ring-2 ring-inset ring-ring/50")}
    >
      <TaskGroupHeaderLayout>
        <Heading level={2} variant="inherit" className="min-w-0 flex-1">
          <Pressable
            className="relative flex h-8 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium"
            aria-expanded={open}
            aria-controls={id}
            onClick={onToggle}
          >
            <ChevronRight
              aria-hidden="true"
              className={`absolute -left-3 size-3 text-muted-foreground transition-transform duration-150 ease-out group-focus-within/header:opacity-100 group-hover/header:opacity-100 @md:static [@media(hover:hover)]:opacity-0 ${open ? "rotate-90" : ""}`}
            />
            <TaskStatusIcon status={status} />
            <span id={`${id}-label`}>{label}</span>
            <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
          </Pressable>
        </Heading>
        {onCreate && (
          <span className="transition-opacity duration-150 group-hover/header:opacity-100 has-focus-visible:opacity-100 [@media(hover:hover)]:opacity-0">
            <IconAction
              size="icon-xs"
              label={`Add task to ${label}`}
              onClick={() => onCreate(status)}
            >
              <Plus aria-hidden="true" />
            </IconAction>
          </span>
        )}
      </TaskGroupHeaderLayout>
      <ul id={id} hidden={!open}>
        {children}
      </ul>
    </div>
  );
}
