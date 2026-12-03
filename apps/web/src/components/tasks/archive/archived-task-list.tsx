import { taskStatusLabels } from "@substrate/contracts/tasks";

import { TaskAssigneeAvatar } from "../assignee/task-assignee-avatar";
import {
  TaskGroupHeaderLayout,
  taskRowAssigneeClassName,
  taskRowClassName,
  taskRowContentClassName,
} from "../list/task-list-layout";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { ProjectDetail, Task } from "../types";
import { archivedByName } from "./archived-by";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageBody } from "@/components/layout/page-layout";
import { rowStateVariants, rowTitleVariants } from "@/components/layout/row-state";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Pressable } from "@/components/ui/pressable";
import { hiddenTaskInline, isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";
import { cn } from "cn";
import { Archive, CornerDownRight, RotateCcw } from "lucide-react";

/** The project's archived tasks, newest first. They are read-only until someone restores them. */
export function ArchivedTaskList({
  detail,
  selectedId,
  onSelect,
  onRestore,
  restorePendingId,
}: {
  detail: ProjectDetail;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRestore?: (task: Task) => void;
  restorePendingId?: string;
}) {
  const tasks = detail.tasks
    .filter(isArchivedTask)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const tasksById = new Map(detail.tasks.map((task) => [task.entityId, task] as const));
  return (
    <section
      aria-label="Archived tasks"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody variant="pane" scroll="body">
        {tasks.length ? (
          <div className="pb-6">
            <TaskGroupHeaderLayout>
              <Heading level={2} variant="inherit" className="min-w-0 flex-1">
                <span className="flex h-8 items-center gap-1.5 px-1.5 text-sm font-medium">
                  {/* The status groups' fold chevron sits here, so the icons line up with them. */}
                  <span aria-hidden="true" className="size-3 shrink-0" />
                  <Archive aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  Archived
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {tasks.length}
                  </span>
                </span>
              </Heading>
              <p className="hidden text-xs text-muted-foreground @md:block">
                Read-only until restored
              </p>
            </TaskGroupHeaderLayout>
            <ul>
              {tasks.map((task) => (
                <ArchivedTaskRow
                  key={task.entityId}
                  task={task}
                  assignee={
                    task.assigneeActorEntityId
                      ? actorsById.get(task.assigneeActorEntityId)
                      : undefined
                  }
                  parentTitle={
                    task.parentTaskEntityId
                      ? tasksById.get(task.parentTaskEntityId)?.title
                      : undefined
                  }
                  archivedBy={archivedByName(detail, task.archivedByActorEntityId)}
                  selected={task.entityId === selectedId}
                  onSelect={() => onSelect(task.entityId)}
                  onRestore={onRestore && (() => onRestore(task))}
                  restorePending={restorePendingId === task.entityId}
                />
              ))}
            </ul>
          </div>
        ) : (
          <ContentNotice
            icon={Archive}
            title="No archived tasks"
            description="Archived tasks leave the list and stay here, read-only, until someone restores them."
          />
        )}
      </PageBody>
    </section>
  );
}

function ArchivedTaskRow({
  task,
  assignee,
  parentTitle,
  archivedBy,
  selected,
  onSelect,
  onRestore,
  restorePending,
}: {
  task: Task;
  assignee?: ProjectDetail["actors"][number];
  parentTitle?: string;
  archivedBy?: string;
  selected: boolean;
  onSelect: () => void;
  onRestore?: () => void;
  restorePending: boolean;
}) {
  return (
    <li
      data-selected={selected || undefined}
      className={cn(
        taskRowClassName,
        rowStateVariants({ selected }),
        !selected && "has-focus-visible:bg-row-hover",
      )}
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        <TaskStatusIcon status={task.status} />
      </span>
      <Pressable
        focus="inset"
        aria-current={selected || undefined}
        onClick={onSelect}
        // oxlint-disable-next-line shadcn/require-static-classes -- The static row layout shared with the task list, so archived rows line up with active ones.
        className={cn(taskRowContentClassName, "text-left")}
      >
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
          {task.parentTaskEntityId && (
            <span className="hidden min-w-0 shrink items-center gap-1 text-xs text-muted-foreground @md:flex">
              <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
              <span className="sr-only">, subtask of </span>
              <span className="truncate">{parentTitle ?? hiddenTaskInline}</span>
            </span>
          )}
        </span>
      </Pressable>
      {task.archivedAt && (
        <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground @sm:flex">
          <span className="sr-only">Archived </span>
          {archivedBy && (
            <span className="hidden max-w-32 truncate @lg:inline">{archivedBy} ·</span>
          )}
          <Timestamp value={task.archivedAt} format="date" />
        </span>
      )}
      {onRestore && (
        <Button
          variant="ghost"
          size="xs"
          className="ml-2 shrink-0"
          disabled={restorePending}
          aria-label={`Restore ${task.title}`}
          onClick={onRestore}
        >
          <RotateCcw aria-hidden="true" />
          <span aria-hidden="true">Restore</span>
        </Button>
      )}
      <span className={taskRowAssigneeClassName}>
        <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
      </span>
    </li>
  );
}
