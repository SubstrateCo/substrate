import { projectCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { descendantIds } from "../../links/task-relations";
import type { Task } from "../../types";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SelectField } from "@/components/forms/select-field";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { projectQueryOptions, projectsQueryOptions } from "@/queries/tasks/options";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Archive, FolderInput, RotateCcw, Trash2 } from "lucide-react";

export function TaskActions({
  canMove,
  canDelete,
  task,
  archivePending,
  onArchive,
  embedded = false,
}: {
  canMove: boolean;
  canDelete: boolean;
  task: Task;
  archivePending: boolean;
  onArchive?: () => void;
  embedded?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRecordPanel();
  const {
    value: action,
    open,
    close,
    restoreFocus,
  } = useStateDialog<"move" | "delete">(embedded && panel ? panel.menuTrigger : trigger);
  const remove = useTasksMutation(organizationId);
  const navigate = useNavigate();
  const archived = isArchivedTask(task);
  const menuFocus = embedded ? panel?.menuTrigger.current : undefined;
  const actionItem = (
    children: ReactNode,
    onSelect: () => void,
    opts?: { destructive?: boolean; disabled?: boolean },
  ) =>
    embedded ? (
      <Button
        variant={opts?.destructive ? "destructive-ghost" : "ghost"}
        size="sm"
        disabled={opts?.disabled}
        onClick={onSelect}
      >
        {children}
      </Button>
    ) : (
      <DropdownMenuItem
        variant={opts?.destructive ? "destructive" : "default"}
        disabled={opts?.disabled}
        onSelect={onSelect}
      >
        {children}
      </DropdownMenuItem>
    );
  const items = (
    <>
      {!archived &&
        canMove &&
        actionItem(
          <>
            <FolderInput aria-hidden="true" />
            Move task
          </>,
          () => open("move", menuFocus),
        )}
      {onArchive &&
        actionItem(
          <>
            {archived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />}
            {archived ? "Restore task" : "Archive task"}
          </>,
          onArchive,
          { disabled: archivePending },
        )}
      {canDelete &&
        (onArchive || canMove) &&
        (embedded ? <Separator /> : <DropdownMenuSeparator />)}
      {canDelete &&
        actionItem(
          <>
            <Trash2 aria-hidden="true" />
            Delete task
          </>,
          () => {
            remove.reset();
            open("delete", menuFocus);
          },
          { destructive: true },
        )}
    </>
  );
  return (
    <>
      {embedded ? (
        <div className="grid gap-1">{items}</div>
      ) : (
        <DropdownMenu>
          <MoreActionsTrigger triggerRef={trigger} />
          <DropdownMenuContent align="end">{items}</DropdownMenuContent>
        </DropdownMenu>
      )}
      {canMove && action === "move" && (
        <TaskMoveDialog task={task} onClose={close} onRestoreFocus={restoreFocus} />
      )}
      {canDelete && action === "delete" && (
        <ConfirmDialog
          title={`Delete “${task.title}”?`}
          description="This task and all its subtasks will be removed, including access to their comments and attachments. This cannot be undone in the app."
          destructive
          confirmLabel="Delete task"
          pending={remove.isPending}
          error={remove.error}
          errorDescription="Couldn’t delete this task. Try again."
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            void remove
              .mutateAsync({
                action: "deleteTask",
                organizationId,
                projectEntityId: task.projectEntityId,
                taskEntityId: task.entityId,
              })
              .then(() =>
                navigate({
                  to: "/tasks",
                  search: { workspaceId: organizationId, projectId: task.projectEntityId },
                  resetScroll: false,
                }),
              )
              .catch(() => {})
          }
        />
      )}
    </>
  );
}

function TaskMoveDialog({
  task,
  onClose,
  onRestoreFocus,
}: {
  task: Task;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const source = useLoadedProject(organizationId, task.projectEntityId).resource.data;
  const [projectId, setProjectId] = useState(task.projectEntityId);
  const [parentId, setParentId] = useState(task.parentTaskEntityId ?? "none");
  const projects = useQuery(projectsQueryOptions(organizationId));
  const destination = useQuery(projectQueryOptions(organizationId, projectId));
  const move = useTasksMutation(organizationId);
  const navigate = useNavigate();
  const destinationData = resourceState(destination).data;
  const { canEdit } = projectCapabilities({
    level: destinationData?.level,
    archived: !!destinationData?.project.archivedAt,
  });
  if (!source) return null;
  const loadError = projects.error ?? destination.error;
  const parentTaskEntityId = parentId === "none" ? null : parentId;
  const unchanged =
    projectId === task.projectEntityId && parentTaskEntityId === task.parentTaskEntityId;
  const canSubmit =
    !move.isPending && !unchanged && !destination.isPending && !loadError && canEdit;
  let parentField: ReactNode;
  if (loadError) {
    parentField = (
      <ErrorState
        title="Couldn’t load destination"
        onRetry={() => {
          void projects.refetch();
          void destination.refetch();
        }}
      />
    );
  } else if (destination.isPending) {
    parentField = <LoadingState label="Loading destination" variant="compact" rows={1} />;
  } else if (!canEdit) {
    parentField = (
      <p role="status" className="text-sm text-muted-foreground">
        You need edit access to the destination project.
      </p>
    );
  } else {
    const excluded = descendantIds(source.tasks, task.entityId).add(task.entityId);
    const parents = destinationData?.tasks.filter((row) => !excluded.has(row.entityId)) ?? [];
    parentField = (
      <SelectField
        label="Parent task"
        value={parentId}
        onChange={(id) => {
          move.reset();
          setParentId(id);
        }}
        options={[
          { value: "none", label: "No parent task" },
          ...parents.map(({ entityId, title }) => ({ value: entityId, label: title })),
        ]}
      />
    );
  }
  return (
    <FormDialog
      title="Move task"
      description={<>Choose a project and parent for “{task.title}”. Its subtasks move with it.</>}
      saveLabel="Move task"
      pending={move.isPending}
      disabled={!canSubmit}
      error={move.error}
      errorDescription="Couldn’t move this task. Check the destination and try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (!canSubmit) return;
        move.mutate(
          {
            action: "moveTask",
            organizationId,
            projectEntityId: task.projectEntityId,
            taskEntityId: task.entityId,
            destinationProjectEntityId: projectId,
            parentTaskEntityId,
          },
          {
            onSuccess: () =>
              void navigate({
                to: "/tasks",
                search: { workspaceId: organizationId, projectId, taskId: task.entityId },
              }).then(onClose),
          },
        );
      }}
    >
      <SelectField
        label="Destination project"
        value={projectId}
        onChange={(id) => {
          move.reset();
          setProjectId(id);
          setParentId("none");
        }}
        options={(resourceState(projects).data ?? [source.project]).map((project) => ({
          value: project.entityId,
          label: project.name,
        }))}
      />
      {parentField}
      {projectId !== task.projectEntityId && (
        <p className="text-sm text-muted-foreground">
          The task, its subtasks, comments, and attachments will use the destination project’s
          access. People there may gain access, and people in the original project may lose it.
        </p>
      )}
    </FormDialog>
  );
}
