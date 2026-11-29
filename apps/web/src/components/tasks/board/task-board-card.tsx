import type { TaskStatus } from "@substrate/contracts/tasks";

import { TaskAssigneeAvatar } from "../assignee/task-assignee-avatar";
import { TaskBlockedCue } from "../list/task-list-item";
import { TaskStatusMenu } from "../list/task-status-menu";
import { taskPriorityLabels } from "../task-cues/task-labels";
import { TaskPriorityIcon } from "../task-cues/task-priority-icon";
import type { ProjectDetail, Task } from "../types";
import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { BoardCard } from "@/components/layout/board";
import { DueDate } from "@/components/time/due-date";
import { Pressable } from "@/components/ui/pressable";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { useDraggable } from "@dnd-kit/core";
import { cn } from "cn";
import { CornerDownRight } from "lucide-react";

export function TaskBoardCard({
  task,
  assignee,
  parentTitle,
  blocked = false,
  selected,
  onSelect,
  onStatusChange,
  statusPending,
}: {
  task: Task;
  assignee?: ProjectDetail["actors"][number];
  parentTitle?: string;
  blocked?: boolean;
  selected: boolean;
  onSelect: () => void;
  onStatusChange?: (status: TaskStatus) => void;
  statusPending: boolean;
}) {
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
