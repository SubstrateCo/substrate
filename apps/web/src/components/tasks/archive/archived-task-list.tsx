import { useInfiniteQuery } from "@tanstack/react-query";

import { TaskAssigneeAvatar, TaskRowTitle, TaskStatusMenu } from "../list/task-list-item";
import {
  TaskGroupHeaderLayout,
  TaskRowShell,
  taskRowContentClassName,
} from "../list/task-list-layout";
import type { TaskDisplayFields } from "../task-fields";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import { useTaskFields } from "../use-task-fields";
import { archivedByName, useTaskArchive } from "./archive-actions";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageBody } from "@/components/layout/page-layout";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { listPhase } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { projectArchivedOptions } from "@/queries/tasks/options";
import { cn } from "cn";
import { Archive, RotateCcw } from "lucide-react";

const archiveEffects = {
  project: { restore: "Restore project", readOnly: "This project and its tasks are read-only." },
  task: { restore: "Restore task", readOnly: "This task is read-only." },
};

export function ArchivedNotice({
  kind,
  archivedAt,
  archivedBy,
  restorePending = false,
  onRestore,
}: {
  kind: keyof typeof archiveEffects;
  archivedAt: string;
  archivedBy?: string;
  restorePending?: boolean;
  onRestore?: () => void;
}) {
  const copy = archiveEffects[kind];
  return (
    <InlineNotice
      icon={Archive}
      action={
        onRestore && (
          <Button variant="outline" size="sm" disabled={restorePending} onClick={onRestore}>
            <RotateCcw aria-hidden="true" />
            {copy.restore}
          </Button>
        )
      }
    >
      Archived {archivedBy ? `by ${archivedBy} ` : ""}on{" "}
      <Timestamp value={archivedAt} format="date" />. {copy.readOnly}
    </InlineNotice>
  );
}

export function ArchivedTaskList({
  detail,
  canEdit,
  selectedId,
  onSelect,
}: {
  detail: ProjectDetail;
  canEdit: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const archive = useTaskArchive(organizationId);
  const { display } = useTaskFields(detail.project.entityId);
  const archivedOptions = projectArchivedOptions(organizationId, detail.project.entityId);
  const archived = useInfiniteQuery(archivedOptions);
  useFirstPageOnLeave(archivedOptions.queryKey);
  const tasks = archived.data?.pages.flatMap((page) => page.items);
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  return (
    <section
      aria-label="Archived tasks"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody variant="pane" scroll="body">
        <ListBody
          phase={listPhase({ items: tasks, loading: archived.isPending, error: archived.error })}
          loading={<LoadingState label="Loading archived tasks" />}
          error={
            <ErrorState
              title="Couldn’t load archived tasks"
              onRetry={() => void archived.refetch()}
            />
          }
          empty={
            <ContentNotice
              icon={Archive}
              title="No archived tasks"
              description="Archived tasks leave the list and stay here, read-only, until someone restores them."
            />
          }
        >
          {(rows) => {
            const titles = new Map(
              [...detail.archivedParents, ...detail.tasks, ...rows].map(
                (task) => [task.entityId, task.title] as const,
              ),
            );
            return (
              <div className="pb-6">
                <TaskGroupHeaderLayout>
                  <div className="min-w-0 flex-1">
                    <Heading level={2} variant="inherit">
                      <span className="flex h-8 items-center gap-1.5 px-1.5 text-sm font-medium">
                        <span aria-hidden="true" className="hidden size-3 shrink-0 @md:block" />
                        <Archive aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Archived
                        <span className="font-normal text-muted-foreground tabular-nums">
                          {rows.length}
                        </span>
                      </span>
                    </Heading>
                  </div>
                  <p className="hidden text-xs text-muted-foreground @md:block">
                    Read-only until restored
                  </p>
                </TaskGroupHeaderLayout>
                <ul className="divide-y divide-border/50">
                  {rows.map((task) => (
                    <ArchivedTaskRow
                      display={display}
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
            );
          }}
        </ListBody>
      </PageBody>
    </section>
  );
}

function ArchivedTaskRow({
  display,
  task,
  assignee,
  parentTitle,
  archivedBy,
  selected,
  onSelect,
  onRestore,
  restorePending,
}: {
  display: TaskDisplayFields;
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
    <TaskRowShell
      selected={selected}
      leading={display.status && <TaskStatusMenu task={task} />}
      meta={
        <>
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
        </>
      }
      trailing={
        display.assignee && (
          <TaskAssigneeAvatar assignee={assignee} assigned={Boolean(task.assigneeActorEntityId)} />
        )
      }
    >
      <TaskOpenLink
        focus="inset"
        task={task}
        aria-current={selected || undefined}
        onClick={onSelect}
        className={cn(taskRowContentClassName, "text-left")}
      >
        <TaskRowTitle display={display} task={task} parentTitle={parentTitle} selected={selected} />
      </TaskOpenLink>
    </TaskRowShell>
  );
}
