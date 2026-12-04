import { useNavigate } from "@tanstack/react-router";

import { useRef } from "react";

import { TaskActionsMenu } from "./task-actions-menu";
import { TaskMoveDialog } from "./task-move-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import type { Task } from "@/components/tasks/types";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTasksMutation } from "@/queries/tasks/mutations";

export function TaskActions({
  task,
  archivePending,
  onArchive,
}: {
  task: Task;
  archivePending: boolean;
  /** Archives an active task, or restores an archived one. */
  onArchive: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const trigger = useRef<HTMLButtonElement>(null);
  const { value: action, open, close, restoreFocus } = useStateDialog<"move" | "delete">(trigger);
  const remove = useTasksMutation(organizationId);
  const navigate = useNavigate();
  return (
    <>
      <TaskActionsMenu
        triggerRef={trigger}
        archived={isArchivedTask(task)}
        archivePending={archivePending}
        onArchive={onArchive}
        onMove={() => open("move")}
        onDelete={() => {
          remove.reset();
          open("delete");
        }}
      />
      {action === "move" && (
        <TaskMoveDialog task={task} onClose={close} onRestoreFocus={restoreFocus} />
      )}
      {action === "delete" && (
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
              .catch(() => {
                // The confirmation dialog shows the mutation error.
              })
          }
        />
      )}
    </>
  );
}
