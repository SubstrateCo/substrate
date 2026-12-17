import { useInfiniteQuery } from "@tanstack/react-query";

import { TaskAssigneeAvatar, TaskRowTitle, TaskStatusMenu } from "../list/task-list-item";
import {
  TaskGroupHeaderLayout,
  taskRowAssigneeClassName,
  taskRowClassName,
  taskRowContentClassName,
} from "../list/task-list-layout";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import { archivedByName, useTaskArchive } from "./archive-actions";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageBody } from "@/components/layout/page-layout";
import { rowStateVariants } from "@/components/layout/row-state";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { projectArchivedOptions } from "@/queries/tasks/options";
import { cn } from "cn";
import { Archive, RotateCcw } from "lucide-react";

/** The project's archived tasks, newest first. They are read-only until someone restores them. */
export function ArchivedTaskList({
  detail,
  canEdit,
  selectedId,
  onSelect,
}: {
  detail: ProjectDetail;
  /** Editors can restore archived tasks. */
  canEdit: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const archive = useTaskArchive(organizationId);
  const archivedOptions = projectArchivedOptions(organizationId, detail.project.entityId);
  const archived = useInfiniteQuery(archivedOptions);
  useFirstPageOnLeave(archivedOptions.queryKey);
  const tasks: Task[] = archived.data?.pages.flatMap((page) => page.items) ?? [];
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  const titles = new Map(
    [...detail.archivedParents, ...detail.tasks, ...tasks].map(
      (task) => [task.entityId, task.title] as const,
    ),
  );
  return (
    <section
      aria-label="Archived tasks"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody variant="pane" scroll="body">
        {archived.isPending && <LoadingState label="Loading archived tasks" />}
        {archived.isError && !archived.data && (
          <ErrorState
            title="Couldn’t load archived tasks"
            onRetry={() => void archived.refetch()}
          />
        )}
        {archived.isSuccess && tasks.length > 0 && (
          <div className="pb-6">
            <TaskGroupHeaderLayout>
              <div className="min-w-0 flex-1">
                <Heading level={2} variant="inherit">
                  <span className="flex h-8 items-center gap-1.5 px-1.5 text-sm font-medium">
                    {/* The status groups' fold chevron sits here, so the icons line up with them. */}
                    <span aria-hidden="true" className="hidden size-3 shrink-0 @md:block" />
                    <Archive aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Archived
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {tasks.length}
                    </span>
                  </span>
                </Heading>
              </div>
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
                    task.parentTaskEntityId ? titles.get(task.parentTaskEntityId) : undefined
                  }
                  archivedBy={archivedByName(detail, task.archivedByActorEntityId)}
                  selected={task.entityId === selectedId}
                  onSelect={() => onSelect(task.entityId)}
                  onRestore={canEdit ? () => archive.restore(task) : undefined}
                  restorePending={archive.pendingId === task.entityId}
                />
              ))}
            </ul>
            {archived.hasNextPage && (
              <span className="mt-2 inline-flex shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={archived.isFetchingNextPage}
                  onClick={() => void archived.fetchNextPage()}
                >
                  Show more archived tasks
                </Button>
              </span>
            )}
          </div>
        )}
        {archived.isSuccess && tasks.length === 0 && (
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
      <TaskStatusMenu task={task} />
      <TaskOpenLink
        focus="inset"
        task={task}
        aria-current={selected || undefined}
        onClick={onSelect}
        // oxlint-disable-next-line shadcn/require-static-classes -- The static row layout shared with the task list, so archived rows line up with active ones.
        className={cn(taskRowContentClassName, "text-left")}
      >
        <TaskRowTitle task={task} parentTitle={parentTitle} selected={selected} />
      </TaskOpenLink>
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
        <div className="ml-2 grid shrink-0">
          <Button
            variant="ghost"
            size="xs"
            disabled={restorePending}
            aria-label={`Restore ${task.title}`}
            onClick={onRestore}
          >
            <RotateCcw aria-hidden="true" />
            <span aria-hidden="true">Restore</span>
          </Button>
        </div>
      )}
      <span className={taskRowAssigneeClassName}>
        <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
      </span>
    </li>
  );
}
