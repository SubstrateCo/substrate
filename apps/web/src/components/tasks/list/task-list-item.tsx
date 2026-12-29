import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { memo } from "react";

import { configuredTask, quickCompletion } from "../configured/task-runtime";
import { TaskStateMenu } from "../configured/task-state-menu";
import { taskTitle } from "../display-names";
import { CompactTaskLabels } from "../labels/task-labels";
import type { useTaskLabels } from "../labels/use-task-labels";
import {
  taskPriorityLabels,
  taskPriorityOrder,
  taskStatusOptions,
} from "../task-cues/task-options";
import { TaskPriorityIcon } from "../task-cues/task-priority-icon";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { TaskDisplayFields } from "../task-fields";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import { TaskRowShell, taskRowContentClassName, taskRowDueDateClassName } from "./task-list-layout";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { rowTitleVariants } from "@/components/layout/row-state";
import { PersonIdentityCard } from "@/components/messaging/people/person-card";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { PersonAvatar } from "@/components/people/person-avatar";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { actorIdentity } from "@/lib/actors/identity";
import { hiddenTaskInline, isClosedTask } from "@/lib/tasks/task-status";
import { useDraggable } from "@dnd-kit/core";
import { cn } from "cn";
import { Ban, Check, CornerDownRight } from "lucide-react";

type TaskCues = {
  labelsForTask?: ReturnType<typeof useTaskLabels>;
  assignee?: ProjectDetail["actors"][number];
  parentTitle?: string;
  blocked?: boolean;
};

export type TaskRowsProps = {
  display: TaskDisplayFields;
  tasks: Task[];
  cues: (task: Task) => TaskCues;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  onStateChange?: (taskId: string, stateId: string) => void;
  statusPending: boolean;
  pendingTaskId?: string | null;
};

export type TaskItemProps = TaskCues &
  Pick<
    TaskRowsProps,
    "display" | "onSelect" | "onStatusChange" | "onStateChange" | "statusPending"
  > & {
    task: Task;
    dragDisabled?: boolean;
    selected: boolean;
  };

export function TaskBlockedCue() {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-destructive">
      <Ban aria-hidden="true" className="size-3" />
      <span className="sr-only">, </span>
      Blocked
    </span>
  );
}

export function TaskPriorityCue({
  priority,
  board = false,
}: {
  priority: Task["priority"];
  board?: boolean;
}) {
  if (!taskPriorityOrder.includes(priority)) return null;
  return (
    <ActionTooltip label={taskPriorityLabels[priority]}>
      <span
        className={
          board
            ? "relative z-10 flex items-center"
            : "flex size-5 shrink-0 items-center justify-center"
        }
      >
        <TaskPriorityIcon priority={priority} />
        <span className="sr-only">
          {board ? taskPriorityLabels[priority] : `, ${taskPriorityLabels[priority]}`}
        </span>
      </span>
    </ActionTooltip>
  );
}

export function TaskParentCue({
  parentTitle,
  inline = false,
}: {
  parentTitle?: string;
  inline?: boolean;
}) {
  return (
    <span
      className={cn(
        "items-center gap-1 text-xs text-muted-foreground",
        inline ? "hidden min-w-0 shrink @md:flex" : "flex",
      )}
    >
      <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
      <span className="sr-only">{inline ? ", subtask of " : "Subtask of "}</span>
      <span className="truncate">{parentTitle ?? hiddenTaskInline}</span>
    </span>
  );
}

export function TaskListRowPreview({
  display,
  task,
  status,
  assignee,
  variant,
}: {
  display: TaskDisplayFields;
  task: Task;
  status: TaskStatus;
  assignee?: ProjectDetail["actors"][number];
  variant: "lifted" | "slot";
}) {
  return (
    <TaskRowShell
      as="div"
      aria-hidden="true"
      className={cn(
        variant === "lifted" ? "cursor-grabbing rounded-md bg-surface shadow-raised" : "opacity-50",
      )}
      leading={
        <span className="flex size-6 shrink-0 items-center justify-center">
          {display.status && <TaskStatusIcon status={status} />}
        </span>
      }
      trailing={
        display.assignee && (
          <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
        )
      }
    >
      <span className={taskRowContentClassName}>
        <span className="min-w-0 flex-1 truncate">{taskTitle(task)}</span>
        <span className="flex size-5 shrink-0 items-center justify-center">
          {display.priority && <TaskPriorityIcon priority={task.priority} />}
        </span>
        <span className={taskRowDueDateClassName}>
          {display.dueDate && task.dueDate && <DueDate value={task.dueDate} />}
        </span>
      </span>
    </TaskRowShell>
  );
}

export function TaskCompletionAction({
  task,
  onStateChange,
  statusPending,
}: Pick<TaskItemProps, "task" | "onStateChange" | "statusPending">) {
  if (!onStateChange) return null;
  const completion = quickCompletion(task);
  if (!completion) return null;
  return (
    <IconAction
      size="icon-xs"
      label={`Complete ${taskTitle(task)}`}
      disabled={statusPending}
      onClick={() => onStateChange(task.entityId, completion.id)}
    >
      <Check aria-hidden />
    </IconAction>
  );
}

export const TaskListItem = memo(function TaskListItem({
  display,
  task,
  assignee,
  parentTitle,
  blocked = false,
  selected,
  onSelect,
  onStatusChange,
  onStateChange,
  dragDisabled,
  statusPending,
  labelsForTask,
}: TaskItemProps) {
  const selectedLabels = labelsForTask?.(task.labelIds);
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.entityId,
    disabled: dragDisabled || (!onStatusChange && !onStateChange) || statusPending,
  });
  return (
    <TaskRowShell
      ref={setNodeRef}
      selected={selected}
      className={cn(isDragging && "opacity-40")}
      leading={
        display.status &&
        (configuredTask(task.variants) ? (
          <TaskStateMenu task={task} onChange={onStateChange} disabled={statusPending} />
        ) : (
          <TaskStatusMenu task={task} onChange={onStatusChange} disabled={statusPending} />
        ))
      }
      trailing={
        <>
          {display.status && onStateChange && (
            <TaskCompletionAction
              task={task}
              onStateChange={onStateChange}
              statusPending={statusPending}
            />
          )}
          {display.assignee && (
            <TaskAssigneeAvatar
              assignee={assignee}
              assigned={Boolean(task.assigneeActorEntityId)}
            />
          )}
        </>
      }
      {...listeners}
    >
      <TaskOpenLink
        focus="inset"
        task={task}
        dragging={isDragging}
        aria-current={selected || undefined}
        onClick={() => onSelect(task.entityId)}
        className={cn(taskRowContentClassName, "text-left")}
      >
        <TaskRowTitle
          display={display}
          task={task}
          parentTitle={parentTitle}
          selected={selected}
          blocked={blocked}
        />
        {!!selectedLabels?.length && (
          <span className="w-1/3 max-w-64 min-w-20 shrink-0">
            <CompactTaskLabels labels={selectedLabels} />
          </span>
        )}
        {display.priority && <TaskPriorityCue priority={task.priority} />}
        <span className={taskRowDueDateClassName}>
          {display.dueDate && task.dueDate && (
            <>
              <span className="sr-only">, due </span>
              <DueDate value={task.dueDate} />
            </>
          )}
        </span>
      </TaskOpenLink>
    </TaskRowShell>
  );
});

export function TaskRowTitle({
  display,
  task,
  parentTitle,
  selected,
  blocked = false,
}: {
  display: TaskDisplayFields;
  task: Task;
  parentTitle?: string;
  selected: boolean;
  blocked?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col items-start gap-1 @md:flex-row @md:items-center @md:gap-2">
      {display.status && taskStatusValues.includes(task.status) && (
        <span className="sr-only">{taskStatusLabels[task.status]}: </span>
      )}
      <span
        className={cn(
          "line-clamp-2 wrap-anywhere @md:line-clamp-none @md:truncate",
          rowTitleVariants({
            state: display.status && isClosedTask(task) ? "closed" : "read",
            selected,
          }),
        )}
        title={task.title}
      >
        {taskTitle(task)}
      </span>
      {display.status && blocked && <TaskBlockedCue />}
      {display.parent && task.parentTaskEntityId && (
        <TaskParentCue parentTitle={parentTitle} inline />
      )}
    </span>
  );
}

export function TaskStatusMenu({
  task: { entityId, status, title },
  onChange,
  disabled = false,
}: {
  task: Task;
  onChange?: TaskRowsProps["onStatusChange"];
  disabled?: boolean;
}) {
  if (!onChange || !taskStatusValues.includes(status)) {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center">
        <TaskStatusIcon status={status} />
      </span>
    );
  }
  return (
    <DropdownMenu>
      <ActionTooltip label="Change status">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label={`Change status of ${taskTitle({ title })}: ${taskStatusLabels[status]}`}
          >
            <TaskStatusIcon status={status} />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={status}
          onValueChange={(next) => {
            const option = taskStatusOptions.find((candidate) => candidate.value === next);
            if (option && option.value !== status && !disabled) onChange(entityId, option.value);
          }}
        >
          {taskStatusOptions.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.icon}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TaskAssigneeAvatar({
  assignee,
  assigned,
}: {
  assignee?: ProjectDetail["actors"][number];
  assigned: boolean;
}) {
  if (assignee) {
    return (
      <HoverCard openDelay={400} closeDelay={150}>
        <HoverCardTrigger asChild>
          <span
            tabIndex={0}
            aria-label={`Assigned to ${assignee.name}`}
            className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ActorAvatar actor={actorIdentity(assignee)} size="xs" />
          </span>
        </HoverCardTrigger>
        <HoverCardContent side="bottom" align="end" collisionPadding={8}>
          <PersonIdentityCard actor={actorIdentity(assignee)} />
        </HoverCardContent>
      </HoverCard>
    );
  }
  const missingName = assigned ? "Former member" : undefined;
  return (
    <span aria-label={missingName ?? "Unassigned"}>
      <PersonAvatar size="xs" name={missingName} />
    </span>
  );
}
