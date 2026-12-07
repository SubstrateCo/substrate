import { errorText } from "@/features/records/format";
import { useTasksWrite } from "@/features/records/queries";
import type { ProjectTask } from "@/features/records/requests";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";

type ArchiveTask = Pick<ProjectTask, "entityId" | "title">;
type TasksWrite = ReturnType<typeof useTasksWrite>;

/** Outside the hook because Undo calls it again. */
function runArchive(
  write: TasksWrite,
  projectEntityId: string,
  task: ArchiveTask,
  archived: boolean,
  undo: boolean,
) {
  const feedback = captureToast();
  write.mutate(
    {
      action: archived ? "archiveTask" : "restoreTask",
      projectEntityId,
      taskEntityId: task.entityId,
    },
    {
      onSuccess: () =>
        feedback.success(archived ? "Task archived" : "Task restored", {
          description: task.title,
          action: undo
            ? {
                label: "Undo",
                onClick: () => runArchive(write, projectEntityId, task, !archived, false),
              }
            : undefined,
        }),
      onError: (error) =>
        feedback.error(
          errorText(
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
export function useTaskArchive(scope: QueryScope, projectEntityId: string) {
  const write = useTasksWrite(scope);
  const variables = write.variables;
  return {
    pendingId:
      write.isPending && variables && "taskEntityId" in variables
        ? variables.taskEntityId
        : undefined,
    archive: (task: ArchiveTask) => runArchive(write, projectEntityId, task, true, true),
    restore: (task: ArchiveTask) => runArchive(write, projectEntityId, task, false, true),
  };
}

export function useProjectRestore(scope: QueryScope) {
  const write = useTasksWrite(scope);
  return {
    pending: write.isPending,
    restore: (projectEntityId: string) => {
      const feedback = captureToast();
      write.mutate(
        { action: "restoreProject", projectEntityId },
        {
          onError: (error) =>
            feedback.error(errorText(error, "Couldn't restore this project. Try again.")),
        },
      );
    },
  };
}
