import { taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { useId, useState, type ReactNode } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { TaskBoard } from "../board/task-board";
import { TaskStatusDrag } from "../drag/task-status-drag";
import { blockedTaskIds } from "../links/task-relations";
import type { ProjectDetail, Task } from "../types";
import { readCollapsedSections, saveCollapsedSections } from "./section-preferences";
import {
  clearedFilters,
  defaultTaskFilters,
  filterTasks,
  hasActiveFilters,
  type TaskFilters,
} from "./task-filters";
import { TaskListItem, TaskListRowPreview } from "./task-list-item";
import { TaskFilterLayout } from "./task-list-layout";
import { TaskListToolbar } from "./task-list-toolbar";
import { TaskStatusGroup } from "./task-status-group";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { useDndContext } from "@dnd-kit/core";
import { ListTodo, Plus, SearchX } from "lucide-react";

type TaskCues = (task: Task) => {
  assignee: ProjectDetail["actors"][number] | undefined;
  parentTitle: string | undefined;
  blocked: boolean;
};

export function TaskList({
  detail,
  view,
  viewControl,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  statusPending = false,
}: {
  detail: ProjectDetail;
  view: "list" | "board";
  viewControl?: ReactNode;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  statusPending?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(() => readCollapsedSections(detail.project.entityId));
  const [filters, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const tasksById = new Map(detail.tasks.map((task) => [task.entityId, task] as const));
  const assignees = detail.actors.filter((actor) =>
    detail.tasks.some((task) => task.assigneeActorEntityId === actor.entityId),
  );
  const filtered = hasActiveFilters(filters);
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const tasks = filterTasks(detail.tasks, filters, blocked);
  const cues: TaskCues = (task) => ({
    assignee: task.assigneeActorEntityId ? actorsById.get(task.assigneeActorEntityId) : undefined,
    parentTitle: task.parentTaskEntityId
      ? tasksById.get(task.parentTaskEntityId)?.title
      : undefined,
    blocked: blocked.has(task.entityId),
  });
  return (
    <section aria-label="Project tasks" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {detail.tasks.length ? (
        <TaskListToolbar
          filters={filters}
          onChange={setFilters}
          assignees={assignees}
          filtered={filtered}
          shown={tasks.length}
          total={detail.tasks.length}
          viewControl={viewControl}
        />
      ) : (
        viewControl && (
          <TaskFilterLayout>
            <div className="ml-auto">{viewControl}</div>
          </TaskFilterLayout>
        )
      )}
      <TaskListBody
        view={view}
        empty={!detail.tasks.length}
        noMatches={filtered && !tasks.length}
        tasks={tasks}
        cues={cues}
        selectedId={selectedId}
        onSelect={onSelect}
        onCreate={onCreate}
        onStatusChange={onStatusChange}
        statusPending={statusPending}
        collapsed={collapsed}
        onToggle={(status, collapse) => {
          const next = { ...collapsed, [status]: collapse };
          setCollapsed(next);
          saveCollapsedSections(detail.project.entityId, next);
        }}
        onClearFilters={() => setFilters(clearedFilters(filters))}
      />
    </section>
  );
}

function TaskListBody({
  view,
  empty,
  noMatches,
  tasks,
  onClearFilters,
  onCreate,
  collapsed,
  onToggle,
  ...rows
}: {
  view: "list" | "board";
  empty: boolean;
  noMatches: boolean;
  tasks: Task[];
  cues: TaskCues;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  statusPending: boolean;
  collapsed: Partial<Record<TaskStatus, boolean>>;
  onToggle: (status: TaskStatus, collapse: boolean) => void;
  onClearFilters: () => void;
}) {
  if (noMatches) return <NoMatchingTasks onClearFilters={onClearFilters} />;
  if (view === "board") return <TaskBoard tasks={tasks} onCreate={onCreate} {...rows} />;
  if (empty) return <EmptyProject onCreate={onCreate} />;
  return (
    <TaskStatusGroups
      tasks={tasks}
      onCreate={onCreate}
      collapsed={collapsed}
      onToggle={onToggle}
      {...rows}
    />
  );
}

function NoMatchingTasks({ onClearFilters }: { onClearFilters: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <ContentNotice
        icon={SearchX}
        title="No matching tasks"
        description="Try a different filter, or clear the filters to see every task."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    </div>
  );
}

function EmptyProject({ onCreate }: { onCreate?: (status?: TaskStatus) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <ContentNotice
        icon={ListTodo}
        title="No tasks yet"
        description={
          onCreate
            ? "Break the project into tasks, then assign and schedule them."
            : "Tasks appear here when a project editor creates them."
        }
        action={
          onCreate && (
            <Button onClick={() => onCreate()}>
              <Plus aria-hidden />
              New task
            </Button>
          )
        }
      />
    </div>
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

function TaskStatusGroups(props: TaskStatusGroupsProps) {
  return (
    <TaskStatusDrag
      tasks={props.tasks}
      statusPending={props.statusPending}
      onStatusChange={props.onStatusChange}
      vertical
      renderOverlay={(task) => (
        <TaskListRowPreview
          task={task}
          status={task.status}
          assignee={props.cues(task).assignee}
          variant="lifted"
        />
      )}
    >
      <TaskStatusGroupRows {...props} />
    </TaskStatusDrag>
  );
}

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
  const tasksByStatus = new Map<TaskStatus, Task[]>();
  for (const task of tasks) {
    const rows = tasksByStatus.get(task.status);
    if (rows) rows.push(task);
    else tasksByStatus.set(task.status, [task]);
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6">
      {taskStatusValues.map((status) => {
        const rows = tasksByStatus.get(status);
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
                  <TaskListItem
                    key={task.entityId}
                    task={task}
                    {...cues(task)}
                    selected={task.entityId === selectedId}
                    statusPending={statusPending}
                    onSelect={() => onSelect(task.entityId)}
                    onStatusChange={
                      onStatusChange ? (next) => onStatusChange(task.entityId, next) : undefined
                    }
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
