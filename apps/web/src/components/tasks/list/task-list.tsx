import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { useNavigate, useSearch } from "@tanstack/react-router";

import { useId, type ReactNode } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { TaskBoard } from "../board/task-board";
import { TaskSwimlaneControl } from "../board/task-swimlane-control";
import { TaskStatusDrag } from "../drag/task-status-drag";
import { blockedTaskIds } from "../links/task-relations";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { ProjectDetail } from "../types";
import {
  clearedFilters,
  defaultTaskFilters,
  filterTasks,
  hasActiveFilters,
  taskAssignees,
  type TaskFilters,
  type TaskView,
} from "./task-filters";
import { TaskListItem, TaskListRowPreview, type TaskRowsProps } from "./task-list-item";
import { TaskGroupHeaderLayout } from "./task-list-layout";
import { TaskListToolbar } from "./task-list-toolbar";
import { taskStatusGroups } from "./task-status-groups";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageBody, PageToolbar } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
/* oxlint-disable deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useLatestCallback } from "@/hooks/lifecycle/use-latest-callback";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { useDndContext, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { Archive, ChevronRight, Columns3, ListTodo, Plus, SearchX } from "lucide-react";
import { toast } from "sonner";

const viewOptions = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

/** The task view and filters kept in the tasks URL. Defaults stay out of the URL. */
function useTaskListSearch() {
  const search = useSearch({
    from: "/_authenticated/_frame/_workspace/tasks/",
    select: (value) => ({
      layout: value.layout,
      search: value.search,
      assignee: value.assignee,
      taskLabelIds: value.taskLabelIds,
      show: value.show,
      order: value.order,
    }),
  });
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
  const { view, filters, onViewChange, onFiltersChange } = useTaskListSearch();
  const swimlane = usePreference(preferences.taskSwimlane);
  const update = useTaskUpdate(organizationId, detail.project.entityId);
  const mobile = !useMinWidth("md");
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
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const taskIds = new Set(detail.tasks.map((task) => task.entityId));
  const parentTitles = new Map(
    [...detail.archivedParents, ...detail.tasks].map((task) => [task.entityId, task.title]),
  );
  const liveTasks = detail.tasks.filter((task) => !isArchivedTask(task));
  const { archivedCount } = detail;
  const assignees = taskAssignees(detail.actors, liveTasks);
  const filtered = hasActiveFilters(filters);
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const tasks = filterTasks(liveTasks, filters, blocked);
  const cues: TaskRowsProps["cues"] = (task) => ({
    labels: detail.project.taskLabels,
    assignee: task.assigneeActorEntityId ? actorsById.get(task.assigneeActorEntityId) : undefined,
    parentTitle: task.parentTaskEntityId ? parentTitles.get(task.parentTaskEntityId) : undefined,
    blocked: blocked.has(task.entityId),
  });
  const changeStatus = useLatestCallback((taskEntityId: string, status: TaskStatus) => {
    if (!canEdit || !taskIds.has(taskEntityId)) return;
    update.mutate(
      { taskEntityId, status },
      { onError: () => toast.error("Couldn't change the status. It was set back.") },
    );
  });
  const rows: TaskRowsProps = {
    tasks,
    cues,
    selectedId,
    onSelect: useLatestCallback(onSelect),
    onCreate,
    onStatusChange: canEdit ? changeStatus : undefined,
    statusPending: update.isPending,
    pendingTaskId: update.isPending ? (update.variables?.taskEntityId ?? null) : null,
  };
  let body;
  if (filtered && !tasks.length) {
    body = (
      <ContentNotice
        icon={SearchX}
        title="No matching tasks"
        description="Try a different filter."
        action={
          <Button variant="outline" onClick={() => onFiltersChange(clearedFilters(filters))}>
            Clear filters
          </Button>
        }
      />
    );
  } else if (view === "board") {
    body = (
      <TaskBoard
        {...rows}
        swimlane={swimlane}
        labels={detail.project.taskLabels}
        actors={detail.actors}
      />
    );
  } else if (!liveTasks.length) {
    body = (
      <EmptyTasks
        archivedCount={archivedCount}
        onCreate={onCreate}
        onShowArchived={onShowArchived}
      />
    );
  } else {
    body = (
      <TaskStatusDrag
        {...rows}
        vertical
        renderOverlay={(task) => (
          <TaskListRowPreview
            task={task}
            status={task.status}
            assignee={cues(task).assignee}
            variant="lifted"
          />
        )}
      >
        <TaskStatusGroupRows {...rows} projectId={detail.project.entityId} />
      </TaskStatusDrag>
    );
  }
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
              labels={detail.project.taskLabels}
              filtered={filtered}
              shown={tasks.length}
              total={liveTasks.length}
              viewControl={viewControl}
            />
          ) : (
            <PageToolbar variant="pane">
              <div className="ml-auto">{viewControl}</div>
            </PageToolbar>
          )
        }
      >
        {body}
      </PageBody>
    </section>
  );
}

function EmptyTasks({
  archivedCount,
  onShowArchived,
  onCreate,
}: {
  archivedCount: number;
  onShowArchived?: () => void;
  onCreate?: () => void;
}) {
  let description = onCreate ? undefined : "Tasks appear here when a project editor creates them.";
  if (archivedCount)
    description =
      archivedCount === 1
        ? "The only task in this project is archived."
        : `All ${archivedCount} tasks in this project are archived.`;
  return (
    <ContentNotice
      icon={archivedCount ? Archive : ListTodo}
      title={archivedCount ? "No active tasks" : "No tasks yet"}
      description={description}
      action={
        onCreate ? (
          <Button onClick={() => onCreate()}>
            <Plus aria-hidden />
            New task
          </Button>
        ) : (
          !!archivedCount &&
          onShowArchived && (
            <Button variant="outline" onClick={onShowArchived}>
              View archived tasks
            </Button>
          )
        )
      }
    />
  );
}

function TaskStatusGroupRows(props: TaskRowsProps & { projectId: string }) {
  const { tasks, cues, onCreate, onStatusChange, statusPending, projectId } = props;
  const sections = preferences.taskSections(projectId);
  const collapsed = usePreference(sections);
  const listId = useId();
  const dnd = useDndContext();
  const dragging = Boolean(dnd.active);
  const dragged = tasks.find((task) => task.entityId === dnd.active?.id);
  const targetStatus = taskStatusValues.find(
    (status) => status === dnd.over?.id && status !== dragged?.status,
  );
  return (
    <div className="pb-6">
      {taskStatusGroups(tasks, props, TaskListItem).map(({ status, rows }) => {
        const open = !collapsed[status];
        // Empty groups fold open while a task is dragged, so the rows below glide down. The
        // drop targets are measured again once a fold ends, as it moves every group below.
        return (
          <Collapsible key={status} open={!!rows.length || dragging}>
            <CollapsibleContent onAnimationEnd={() => dnd.measureDroppableContainers([])}>
              <TaskStatusGroup
                id={`${listId}-${status}`}
                status={status}
                count={rows.length}
                open={open}
                onToggle={() => sections.write({ ...collapsed, [status]: open })}
                onCreate={onCreate}
                dropDisabled={!onStatusChange || statusPending}
                source={status === dragged?.status}
              >
                {rows}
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
        <div className="min-w-0 flex-1">
          <Heading level={2} variant="inherit">
            <span className="grid w-fit max-w-full min-w-0 grid-cols-1">
              <Pressable
                focusShape="control"
                aria-expanded={open}
                aria-controls={id}
                onClick={onToggle}
              >
                <span className="relative flex h-8 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium">
                  <ChevronRight
                    aria-hidden="true"
                    className={`absolute -left-3 size-3 text-muted-foreground transition-transform duration-150 ease-out group-focus-within/header:opacity-100 group-hover/header:opacity-100 @md:static [@media(hover:hover)]:opacity-0 ${open ? "rotate-90" : ""}`}
                  />
                  <TaskStatusIcon status={status} />
                  <span id={`${id}-label`}>{label}</span>
                  <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
                </span>
              </Pressable>
            </span>
          </Heading>
        </div>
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
        {open && children}
      </ul>
    </div>
  );
}
