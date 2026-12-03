import { taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { useId, type ReactNode } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { TaskBoard } from "../board/task-board";
import { TaskStatusDrag } from "../drag/task-status-drag";
import { blockedTaskIds } from "../links/task-relations";
import type { ProjectDetail, Task } from "../types";
import {
  clearedFilters,
  filterTasks,
  hasActiveFilters,
  type TaskFilters,
  type TaskView,
} from "./task-filters";
import { TaskListItem, TaskListRowPreview } from "./task-list-item";
import { TaskFilterLayout } from "./task-list-layout";
import { TaskListToolbar } from "./task-list-toolbar";
import { TaskStatusGroup } from "./task-status-group";
import { PageBody } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { preferences, usePreference } from "@/lib/device-preferences";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useDndContext } from "@dnd-kit/core";
import { Archive, ListTodo, Plus, SearchX } from "lucide-react";

type TaskCues = (task: Task) => {
  assignee: ProjectDetail["actors"][number] | undefined;
  parentTitle: string | undefined;
  blocked: boolean;
};

export function TaskList({
  detail,
  view,
  viewControl,
  filters,
  onFiltersChange,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  onShowArchived,
  statusPending = false,
}: {
  detail: ProjectDetail;
  /** Opens the Archived tab from the empty state when every task is archived. */
  onShowArchived?: () => void;
  view: TaskView;
  viewControl?: ReactNode;
  filters: TaskFilters;
  onFiltersChange: (filters: TaskFilters) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  statusPending?: boolean;
}) {
  const sections = preferences.taskSections(detail.project.entityId);
  const collapsed = usePreference(sections);
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const tasksById = new Map(detail.tasks.map((task) => [task.entityId, task] as const));
  // Archived tasks have their own tab. They still name parents and block linked tasks.
  const liveTasks = detail.tasks.filter((task) => !isArchivedTask(task));
  const archivedCount = detail.tasks.length - liveTasks.length;
  const assignees = detail.actors.filter((actor) =>
    liveTasks.some((task) => task.assigneeActorEntityId === actor.entityId),
  );
  const filtered = hasActiveFilters(filters);
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const tasks = filterTasks(liveTasks, filters, blocked);
  const cues: TaskCues = (task) => ({
    assignee: task.assigneeActorEntityId ? actorsById.get(task.assigneeActorEntityId) : undefined,
    parentTitle: task.parentTaskEntityId
      ? tasksById.get(task.parentTaskEntityId)?.title
      : undefined,
    blocked: blocked.has(task.entityId),
  });
  return (
    <section aria-label="Project tasks" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody
        variant="pane"
        scroll={view === "list" ? "body" : "content"}
        header={
          liveTasks.length ? (
            <TaskListToolbar
              filters={filters}
              onChange={onFiltersChange}
              assignees={assignees}
              filtered={filtered}
              shown={tasks.length}
              total={liveTasks.length}
              viewControl={viewControl}
            />
          ) : (
            viewControl && (
              <TaskFilterLayout>
                <div className="ml-auto">{viewControl}</div>
              </TaskFilterLayout>
            )
          )
        }
      >
        <TaskListBody
          view={view}
          empty={!liveTasks.length}
          archivedCount={archivedCount}
          onShowArchived={onShowArchived}
          noMatches={filtered && !tasks.length}
          tasks={tasks}
          cues={cues}
          selectedId={selectedId}
          onSelect={onSelect}
          onCreate={onCreate}
          onStatusChange={onStatusChange}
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
        description="Try a different filter, or clear the filters to see every task."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    );
  if (view === "board") return <TaskBoard tasks={tasks} onCreate={onCreate} {...rows} />;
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
