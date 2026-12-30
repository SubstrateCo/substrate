import type { WorkspaceLabel } from "@substrate/contracts/labels";
import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";

import { memo, useId, type ReactNode } from "react";

import { taskTitle } from "../display-names";
import { TaskStatusDrag } from "../drag/task-status-drag";
import { CompactTaskLabels } from "../labels/task-labels";
import {
  TaskAssigneeAvatar,
  TaskBlockedCue,
  TaskParentCue,
  TaskPriorityCue,
  TaskStatusMenu,
  type TaskItemProps,
  type TaskRowsProps,
} from "../list/task-list-item";
import { taskStatusGroups } from "../list/task-status-groups";
import type { TaskGrouping } from "../list/task-view-options";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail } from "../types";
import { taskSwimlanes, type TaskSwimlane } from "./task-swimlanes";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Board, BoardCard, BoardColumn } from "@/components/layout/board";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";

export function TaskBoard({
  grouping = "state",
  swimlane = "none",
  labels = [],
  actors = [],
  ...props
}: TaskRowsProps & {
  swimlane?: TaskSwimlane;
  grouping?: Exclude<TaskGrouping, "type">;
  labels?: readonly WorkspaceLabel[];
  actors?: ProjectDetail["actors"];
}) {
  const { tasks, statusPending, onStatusChange, onCreate } = props;
  return (
    <TaskStatusDrag
      {...props}
      onStatusChange={props.display.status && grouping === "state" ? onStatusChange : undefined}
      renderOverlay={(task) => (
        <BoardCard overlay size="sm">
          <span className="truncate font-medium">{taskTitle(task)}</span>
        </BoardCard>
      )}
    >
      <TaskBoardLanes {...{ tasks, swimlane, labels, actors, grouping, statusPending }}>
        {(laneTasks) =>
          taskStatusGroups(laneTasks, props, TaskBoardCard, grouping, actors).map(
            ({ id, name, status, rows }) =>
              status ? (
                <TaskBoardColumn
                  key={status}
                  status={status}
                  count={rows.length}
                  onCreate={onCreate}
                  disabled={!onStatusChange || statusPending}
                >
                  {rows}
                </TaskBoardColumn>
              ) : (
                <BoardColumn
                  key={id}
                  label={name}
                  listLabel={`${name} tasks`}
                  count={rows.length}
                  empty={rows.length ? undefined : "No tasks"}
                >
                  {rows}
                </BoardColumn>
              ),
          )
        }
      </TaskBoardLanes>
    </TaskStatusDrag>
  );
}

export function TaskBoardLanes({
  tasks,
  swimlane,
  labels,
  actors,
  grouping,
  statusPending,
  children,
}: {
  tasks: ProjectDetail["tasks"];
  swimlane: TaskSwimlane;
  labels: readonly WorkspaceLabel[];
  actors: ProjectDetail["actors"];
  grouping: TaskGrouping;
  statusPending: boolean;
  children: (tasks: ProjectDetail["tasks"]) => ReactNode;
}) {
  return (
    <section
      aria-label="Task board"
      aria-busy={statusPending}
      className="@container/board flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-auto p-6"
    >
      {taskSwimlanes(tasks, swimlane, labels, actors).map((lane) => (
        <Collapsible
          key={`${tasks[0]?.projectEntityId}:${swimlane}:${lane.id}`}
          defaultOpen
          asChild
        >
          <section
            aria-label={lane.name}
            className={cn(
              "flex min-w-max flex-col gap-3 @2xl/board:min-w-0",
              swimlane === "none" && "min-h-0 flex-1",
            )}
          >
            {swimlane !== "none" && (
              <Heading level={2} variant="inherit">
                <CollapsibleTrigger asChild>
                  <Button variant="disclosure" size="xs">
                    <ChevronRight
                      aria-hidden="true"
                      className="group-data-[state=open]/button:rotate-90"
                    />
                    {lane.name}
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {lane.tasks.length}
                    </span>
                  </Button>
                </CollapsibleTrigger>
              </Heading>
            )}
            <CollapsibleContent asChild>
              <div className="flex min-h-0 flex-1">
                <Board
                  aria-label={
                    grouping === "none"
                      ? lane.name
                      : `${lane.name} by ${grouping === "state" ? "status" : grouping}`
                  }
                  scroll="parent"
                >
                  {children(lane.tasks)}
                </Board>
              </div>
            </CollapsibleContent>
          </section>
        </Collapsible>
      ))}
    </section>
  );
}

function TaskBoardColumn({
  status,
  count,
  onCreate,
  disabled,
  children,
}: {
  status: TaskStatus;
  count: number;
  onCreate?: (status: TaskStatus) => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const { setNodeRef, isOver } = useDroppable({ id, data: { status }, disabled });
  const label = taskStatusLabels[status];
  return (
    <BoardColumn
      ref={setNodeRef}
      label={label}
      listLabel={`${label} tasks`}
      count={count}
      icon={<TaskStatusIcon status={status} />}
      onAdd={onCreate && (() => onCreate(status))}
      addLabel={`Add task to ${label}`}
      empty={count ? undefined : "No tasks"}
      isOver={isOver}
    >
      {children}
    </BoardColumn>
  );
}

const TaskBoardCard = memo(function TaskBoardCard({
  display,
  task,
  assignee,
  parentTitle,
  blocked = false,
  selected,
  onSelect,
  onStatusChange,
  dragDisabled,
  statusPending,
  labelsForTask,
}: TaskItemProps) {
  const open = () => onSelect(task.entityId);
  const selectedLabels = labelsForTask?.(task.labelIds);
  const id = useId();
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id,
    data: { taskId: task.entityId },
    disabled: dragDisabled || !onStatusChange || statusPending,
  });
  return (
    <BoardCard ref={setNodeRef} size="sm" selected={selected} dragging={isDragging} {...listeners}>
      <ActionTooltip label={taskTitle(task)}>
        <TaskOpenLink
          task={task}
          dragging={isDragging}
          aria-label={`Open ${taskTitle(task)}`}
          aria-current={selected || undefined}
          onClick={open}
          focus="stretched"
          className="line-clamp-2 min-w-0 text-left font-medium wrap-break-word"
        >
          {taskTitle(task)}
        </TaskOpenLink>
      </ActionTooltip>
      {display.parent && task.parentTaskEntityId && <TaskParentCue parentTitle={parentTitle} />}
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="relative z-10 shrink-0">
          {display.status && (
            <TaskStatusMenu task={task} onChange={onStatusChange} disabled={statusPending} />
          )}
        </span>
        {display.priority && task.priority !== "none" && (
          <TaskPriorityCue priority={task.priority} board />
        )}
        {display.status && blocked && <TaskBlockedCue />}
        <span className="min-w-0 flex-1">
          {!!selectedLabels?.length && <CompactTaskLabels labels={selectedLabels} onOpen={open} />}
        </span>
        {display.assignee && task.assigneeActorEntityId && (
          <span className="relative z-10 flex shrink-0">
            <TaskAssigneeAvatar assignee={assignee} assigned />
          </span>
        )}
      </div>
      {display.dueDate && task.dueDate && (
        <span className="text-xs text-muted-foreground">
          <DueDate value={task.dueDate} />
        </span>
      )}
    </BoardCard>
  );
});
