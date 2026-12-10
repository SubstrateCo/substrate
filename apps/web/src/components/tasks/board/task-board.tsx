import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { memo, useId, type ReactNode } from "react";

import { TaskStatusDrag } from "../drag/task-status-drag";
import { CompactTaskLabels } from "../labels/compact-task-labels";
import {
  TaskAssigneeAvatar,
  TaskBlockedCue,
  TaskStatusMenu,
  type TaskItemProps,
} from "../list/task-list-item";
import { taskPriorityLabels } from "../task-cues/task-options";
import { TaskPriorityIcon } from "../task-cues/task-priority-icon";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import { taskSwimlanes, type TaskSwimlane } from "./task-swimlanes";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Board, BoardCard, BoardColumn } from "@/components/layout/board";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { ChevronRight, CornerDownRight } from "lucide-react";

export function TaskBoard({
  tasks,
  cues,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  statusPending,
  swimlane = "none",
  labels = [],
  actors = [],
}: {
  tasks: Task[];
  cues: (task: Task) => Pick<TaskItemProps, "assignee" | "parentTitle" | "blocked" | "labels">;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  statusPending: boolean;
  swimlane?: TaskSwimlane;
  labels?: ProjectDetail["project"]["taskLabels"];
  actors?: ProjectDetail["actors"];
}) {
  return (
    <TaskStatusDrag
      tasks={tasks}
      statusPending={statusPending}
      onStatusChange={onStatusChange}
      renderOverlay={(task) => (
        <BoardCard overlay size="sm">
          <span className="truncate font-medium">{task.title}</span>
        </BoardCard>
      )}
    >
      <section
        aria-label="Task board"
        aria-busy={statusPending}
        className="@container/task-board flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-auto p-6"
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
                "flex min-w-max flex-col gap-3 @2xl/task-board:min-w-0",
                swimlane === "none" && "min-h-0 flex-1",
              )}
            >
              {swimlane !== "none" && (
                <Heading level={2} variant="inherit">
                  <CollapsibleTrigger asChild>
                    <Button variant="disclosure" size="xs" className="group">
                      <ChevronRight
                        aria-hidden="true"
                        className="group-data-[state=open]:rotate-90"
                      />
                      {lane.name}
                      <span className="font-normal text-muted-foreground tabular-nums">
                        {lane.tasks.length}
                      </span>
                    </Button>
                  </CollapsibleTrigger>
                </Heading>
              )}
              <CollapsibleContent className="flex min-h-0 flex-1">
                <Board aria-label={`${lane.name} by status`} className="overflow-visible">
                  {taskStatusValues.map((status) => {
                    const rows = lane.tasks.filter((task) => task.status === status);
                    return (
                      <TaskBoardColumn
                        key={status}
                        status={status}
                        count={rows.length}
                        onCreate={onCreate}
                        disabled={!onStatusChange || statusPending}
                      >
                        {rows.map((task) => (
                          <TaskBoardRow
                            key={task.entityId}
                            task={task}
                            {...cues(task)}
                            selected={selectedId === task.entityId}
                            statusPending={statusPending}
                            onSelect={onSelect}
                            onStatusChange={onStatusChange}
                          />
                        ))}
                      </TaskBoardColumn>
                    );
                  })}
                </Board>
              </CollapsibleContent>
            </section>
          </Collapsible>
        ))}
      </section>
    </TaskStatusDrag>
  );
}

/**
 * One card. It takes the task's own values and the board's stable handlers, so a change to
 * another task does not render it again.
 */
const TaskBoardRow = memo(function TaskBoardRow({
  task,
  onSelect,
  onStatusChange,
  ...card
}: Omit<TaskItemProps, "onSelect" | "onStatusChange"> & {
  onSelect: (id: string) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
}) {
  return (
    <TaskBoardCard
      {...card}
      task={task}
      onSelect={() => onSelect(task.entityId)}
      onStatusChange={onStatusChange && ((next) => onStatusChange(task.entityId, next))}
    />
  );
});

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
      className="@2xl/task-board:min-w-0"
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

function TaskBoardCard({
  task,
  assignee,
  parentTitle,
  blocked = false,
  selected,
  onSelect,
  onStatusChange,
  statusPending = false,
  labels = [],
}: TaskItemProps) {
  const selectedLabels = labels.filter((label) => task.labelIds?.includes(label.id));
  const id = useId();
  // A task drags to a new status only when its status can change and no change is pending.
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id,
    data: { taskId: task.entityId },
    disabled: !onStatusChange || statusPending,
  });
  return (
    <BoardCard
      ref={setNodeRef}
      size="sm"
      selected={selected}
      className={cn(isDragging && "opacity-40")}
      {...listeners}
    >
      <ActionTooltip label={task.title}>
        <TaskOpenLink
          task={task}
          dragging={isDragging}
          aria-label={`Open ${task.title}`}
          aria-current={selected || undefined}
          onClick={onSelect}
          focus="stretched"
          className="line-clamp-2 min-w-0 text-left font-medium wrap-break-word"
        >
          {task.title}
        </TaskOpenLink>
      </ActionTooltip>
      {task.parentTaskEntityId && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
          <span className="sr-only">Subtask of </span>
          <span className="truncate">{parentTitle ?? hiddenTaskInline}</span>
        </p>
      )}
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="relative z-10 shrink-0">
          <TaskStatusMenu
            status={task.status}
            title={task.title}
            onChange={onStatusChange}
            disabled={statusPending}
          />
        </span>
        {task.priority !== "none" && (
          <ActionTooltip label={taskPriorityLabels[task.priority]}>
            <span className="relative z-10 flex items-center">
              <TaskPriorityIcon priority={task.priority} />
              <span className="sr-only">{taskPriorityLabels[task.priority]}</span>
            </span>
          </ActionTooltip>
        )}
        {blocked && <TaskBlockedCue />}
        <span className="min-w-0 flex-1">
          {!!selectedLabels.length && (
            <CompactTaskLabels labels={selectedLabels} onOpen={onSelect} />
          )}
        </span>
        {task.assigneeActorEntityId && (
          <span className="relative z-10 flex shrink-0">
            <TaskAssigneeAvatar
              assignee={assignee}
              assigned={Boolean(task.assigneeActorEntityId)}
            />
          </span>
        )}
      </div>
      {task.dueDate && (
        <span className="text-xs text-muted-foreground">
          <DueDate value={task.dueDate} />
        </span>
      )}
    </BoardCard>
  );
}
