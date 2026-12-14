import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";
import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import { memo } from "react";

import { CompactTaskLabels } from "../labels/compact-task-labels";
import { taskPriorityLabels, taskStatusOptions } from "../task-cues/task-options";
import { TaskPriorityIcon } from "../task-cues/task-priority-icon";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import {
  taskRowAssigneeClassName,
  taskRowClassName,
  taskRowContentClassName,
  taskRowDueDateClassName,
} from "./task-list-layout";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { rowStateVariants, rowTitleVariants } from "@/components/layout/row-state";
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
import { Ban, CornerDownRight } from "lucide-react";

export function TaskBlockedCue() {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-destructive">
      <Ban aria-hidden="true" className="size-3" />
      <span className="sr-only">, </span>
      Blocked
    </span>
  );
}

// A static copy of a row for drags: "lifted" follows the pointer, and "slot" marks where the
// row will land in its new status group.
export function TaskListRowPreview({
  task,
  status,
  assignee,
  variant,
}: {
  task: Task;
  status: TaskStatus;
  assignee?: ProjectDetail["actors"][number];
  variant: "lifted" | "slot";
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        taskRowClassName,
        variant === "lifted" && "cursor-grabbing rounded-md bg-surface shadow-raised",
        variant === "slot" && "opacity-50",
      )}
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        <TaskStatusIcon status={status} />
      </span>
      <span className={taskRowContentClassName}>
        <span className="min-w-0 flex-1 truncate">{task.title}</span>
        <span className="flex size-5 shrink-0 items-center justify-center">
          <TaskPriorityIcon priority={task.priority} />
        </span>
        <span className={taskRowDueDateClassName}>
          {task.dueDate && <DueDate value={task.dueDate} />}
        </span>
      </span>
      <span className={taskRowAssigneeClassName}>
        <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
      </span>
    </div>
  );
}

type TaskCues = {
  labels?: readonly ProjectLabel[];
  assignee?: ProjectDetail["actors"][number];
  parentTitle?: string;
  blocked?: boolean;
};

/** Both views pass stable handlers to memoized rows and cards. */
export type TaskRowsProps = {
  tasks: Task[];
  cues: (task: Task) => TaskCues;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  statusPending: boolean;
};

export type TaskItemProps = TaskCues &
  Pick<TaskRowsProps, "onSelect" | "onStatusChange" | "statusPending"> & {
    task: Task;
    selected: boolean;
  };

export const TaskListItem = memo(function TaskListItem({
  task,
  assignee,
  parentTitle,
  blocked = false,
  selected,
  onSelect,
  onStatusChange,
  statusPending,
  labels = [],
}: TaskItemProps) {
  const selectedLabels = labels.filter((label) => task.labelIds?.includes(label.id));
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.entityId,
    disabled: !onStatusChange || statusPending,
  });
  return (
    <li
      ref={setNodeRef}
      data-selected={selected || undefined}
      className={cn(
        taskRowClassName,
        rowStateVariants({ selected }),
        !selected && "has-focus-visible:bg-row-hover",
        isDragging && "opacity-40",
      )}
      {...listeners}
    >
      <TaskStatusMenu task={task} onChange={onStatusChange} disabled={statusPending} />
      <TaskOpenLink
        focus="inset"
        task={task}
        dragging={isDragging}
        aria-current={selected || undefined}
        onClick={() => onSelect(task.entityId)}
        // oxlint-disable-next-line shadcn/require-static-classes -- A static layout string shared with the loading rows in project-layout.tsx, so the skeleton lines up with the row.
        className={cn(taskRowContentClassName, "text-left")}
      >
        <TaskRowTitle task={task} parentTitle={parentTitle} selected={selected} blocked={blocked} />
        {!!selectedLabels.length && (
          <span className="w-1/3 max-w-64 min-w-20 shrink-0">
            <CompactTaskLabels labels={selectedLabels} />
          </span>
        )}
        <ActionTooltip label={taskPriorityLabels[task.priority]}>
          <span className="flex size-5 shrink-0 items-center justify-center">
            <TaskPriorityIcon priority={task.priority} />
            <span className="sr-only">, {taskPriorityLabels[task.priority]}</span>
          </span>
        </ActionTooltip>
        <span className={taskRowDueDateClassName}>
          {task.dueDate && (
            <>
              <span className="sr-only">, due </span>
              <DueDate value={task.dueDate} />
            </>
          )}
        </span>
      </TaskOpenLink>
      <span className={taskRowAssigneeClassName}>
        <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
      </span>
    </li>
  );
});

/** A row's title, cues and parent. Active and archived task rows share it. */
export function TaskRowTitle({
  task,
  parentTitle,
  selected,
  blocked = false,
}: {
  task: Task;
  parentTitle?: string;
  selected: boolean;
  blocked?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col items-start gap-1 @md:flex-row @md:items-center @md:gap-2">
      <span className="sr-only">{taskStatusLabels[task.status]}: </span>
      <span
        className={cn(
          "line-clamp-2 wrap-anywhere @md:line-clamp-none @md:truncate",
          rowTitleVariants({ state: isClosedTask(task) ? "closed" : "read", selected }),
        )}
        title={task.title}
      >
        {task.title}
      </span>
      {blocked && <TaskBlockedCue />}
      {task.parentTaskEntityId && (
        <span className="hidden min-w-0 shrink items-center gap-1 text-xs text-muted-foreground @md:flex">
          <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
          <span className="sr-only">, subtask of </span>
          <span className="truncate">{parentTitle ?? hiddenTaskInline}</span>
        </span>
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
  if (!onChange)
    return (
      <span className="flex size-6 shrink-0 items-center justify-center">
        <TaskStatusIcon status={status} />
      </span>
    );
  return (
    <DropdownMenu>
      <ActionTooltip label="Change status">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label={`Change status of ${title}: ${taskStatusLabels[status]}`}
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
  if (assignee)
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
        <HoverCardContent side="bottom" align="end" collisionPadding={8} className="w-80">
          <PersonIdentityCard actor={actorIdentity(assignee)} />
        </HoverCardContent>
      </HoverCard>
    );
  const missingName = assigned ? "Former member" : undefined;
  return (
    <span aria-label={missingName ?? "Unassigned"}>
      <PersonAvatar size="xs" name={missingName} />
    </span>
  );
}
