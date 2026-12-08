import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { memo, type ReactNode } from "react";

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
import type { Task } from "../types";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Board, BoardCard, BoardColumn } from "@/components/layout/board";
import { DueDate } from "@/components/time/due-date";
import { Pressable } from "@/components/ui/pressable";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { CornerDownRight } from "lucide-react";

export function TaskBoard({
  tasks,
  cues,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  statusPending,
}: {
  tasks: Task[];
  cues: (task: Task) => Pick<TaskItemProps, "assignee" | "parentTitle" | "blocked" | "labels">;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  statusPending: boolean;
}) {
  return (
    <TaskStatusDrag
      tasks={tasks}
      statusPending={statusPending}
      onStatusChange={onStatusChange}
      renderOverlay={(task) => (
        <BoardCard overlay>
          <span className="truncate font-medium">{task.title}</span>
        </BoardCard>
      )}
    >
      <Board aria-label="Task board" aria-busy={statusPending} className="p-6">
        {taskStatusValues.map((status) => {
          const rows = tasks.filter((task) => task.status === status);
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
  const { setNodeRef, isOver } = useDroppable({ id: status, disabled });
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
  // A task drags to a new status only when its status can change and no change is pending.
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.entityId,
    disabled: !onStatusChange || statusPending,
  });
  return (
    <BoardCard
      ref={setNodeRef}
      selected={selected}
      className={cn(isDragging && "opacity-40")}
      {...listeners}
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className="relative z-10 shrink-0">
          <TaskStatusMenu
            status={task.status}
            title={task.title}
            onChange={onStatusChange}
            disabled={statusPending}
          />
        </span>
        <ActionTooltip label={task.title}>
          <Pressable
            aria-label={`Open ${task.title}`}
            aria-current={selected || undefined}
            onClick={onSelect}
            focus="stretched"
            className="min-w-0 flex-1 truncate py-0.5 text-left font-medium"
          >
            {task.title}
          </Pressable>
        </ActionTooltip>
      </div>
      {task.parentTaskEntityId && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
          <span className="sr-only">Subtask of </span>
          <span className="truncate">{parentTitle ?? hiddenTaskInline}</span>
        </p>
      )}
      {!!selectedLabels.length && <CompactTaskLabels labels={selectedLabels} onOpen={onSelect} />}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ActionTooltip label={taskPriorityLabels[task.priority]}>
          <span className="relative z-10 flex items-center">
            <TaskPriorityIcon priority={task.priority} />
            <span className="sr-only">{taskPriorityLabels[task.priority]}</span>
          </span>
        </ActionTooltip>
        {task.dueDate && <DueDate value={task.dueDate} />}
        {blocked && <TaskBlockedCue />}
        <span className="flex-1" />
        <span className="relative z-10 flex">
          <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
        </span>
      </div>
    </BoardCard>
  );
}
