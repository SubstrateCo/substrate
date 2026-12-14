import type { ProjectDetail, Task } from "../types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { toast } from "sonner";

/** The name of the person or agent who archived a project or task, if the project lists them. */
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

/**
 * Archives or restores a task. It is outside the hook because Undo calls it again, and a function
 * that calls itself stops the React Compiler from memoising the hook.
 */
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

/** Archives and restores tasks at once. Both are reversible, so the toast offers Undo. */
export function useTaskArchive(organizationId: string) {
  const mutation = useTasksMutation(organizationId);
  const variables = mutation.variables;
  const run = (task: Task, archived: boolean, undo: boolean) =>
    runArchive(mutation, organizationId, task, archived, undo);
  return {
    pendingId:
      mutation.isPending && variables && "taskEntityId" in variables
        ? variables.taskEntityId
        : undefined,
    archive: (task: Task) => run(task, true, true),
    restore: (task: Task) => run(task, false, true),
  };
}

export function useProjectRestore(organizationId: string) {
  const mutation = useTasksMutation(organizationId);
  const variables = mutation.variables;
  return {
    pendingId:
      mutation.isPending && variables && "projectEntityId" in variables
        ? variables.projectEntityId
        : undefined,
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
