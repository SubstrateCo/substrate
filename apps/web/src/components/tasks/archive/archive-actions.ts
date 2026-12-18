import type { ProjectDetail, Task } from "../types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { toast } from "sonner";

export function archivedByName(
  detail: (Pick<ProjectDetail, "actors"> & Partial<Pick<ProjectDetail, "members">>) | undefined,
  actorEntityId?: string | null,
) {
  if (!detail || !actorEntityId) return undefined;
  return (
    detail.actors.find((actor) => actor.entityId === actorEntityId)?.name ??
    detail.members?.find((member) => member.actorEntityId === actorEntityId)?.name
  );
}

type TasksMutation = ReturnType<typeof useTasksMutation>;

function runArchive(
  mutation: TasksMutation,
  organizationId: string,
  task: Task,
  archived: boolean,
  undo: boolean,
) {
  mutation.mutate(
    {
      action: archived ? "archiveTask" : "restoreTask",
      organizationId,
      projectEntityId: task.projectEntityId,
      taskEntityId: task.entityId,
    },
    {
      onSuccess: () =>
        toast.success(archived ? "Task archived" : "Task restored", {
          description: task.title,
          action: undo
            ? {
                label: "Undo",
                onClick: () => runArchive(mutation, organizationId, task, !archived, false),
              }
            : undefined,
        }),
      onError: (error) =>
        toast.error(
          actionErrorMessage(
            error,
            archived
              ? "Couldn't archive this task. Try again."
              : "Couldn't restore this task. Try again.",
          ),
        ),
    },
  );
}

export function useTaskArchive(organizationId: string) {
  const mutation = useTasksMutation(organizationId);
  const vars = mutation.variables;
  return {
    pendingId: mutation.isPending && vars && "taskEntityId" in vars ? vars.taskEntityId : undefined,
    archive: (task: Task) => runArchive(mutation, organizationId, task, true, true),
    restore: (task: Task) => runArchive(mutation, organizationId, task, false, true),
  };
}

export function useProjectRestore(organizationId: string) {
  const mutation = useTasksMutation(organizationId);
  const vars = mutation.variables;
  return {
    pendingId:
      mutation.isPending && vars && "projectEntityId" in vars ? vars.projectEntityId : undefined,
    restore: (projectEntityId: string) =>
      mutation.mutate(
        { action: "restoreProject", organizationId, projectEntityId },
        {
          onError: (error) =>
            toast.error(actionErrorMessage(error, "Couldn’t restore this project. Try again.")),
        },
      ),
  };
}
