import { actionErrorMessage } from "@/components/feedback/action-error-message";
import type { Task } from "@/components/tasks/types";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { toast } from "sonner";

/** Archives and restores tasks at once. Both are reversible, so the toast offers Undo. */
export function useTaskArchive(organizationId: string) {
  const mutation = useTasksMutation(organizationId);
  const variables = mutation.variables;
  function run(task: Task, archived: boolean, undo: boolean) {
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
              ? { label: "Undo", onClick: () => run(task, !archived, false) }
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
  return {
    pendingId:
      mutation.isPending && variables && "taskEntityId" in variables
        ? variables.taskEntityId
        : undefined,
    archive: (task: Task) => run(task, true, true),
    restore: (task: Task) => run(task, false, true),
  };
}
