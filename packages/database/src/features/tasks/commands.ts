import type { RepositoryContext } from "../../core/repository-context";
import type { TaskFields } from "./contracts";
import { requireTaskWrite, taskRepository, updateTaskFields } from "./repository";

/** Fields precede a move; labels always belong to the destination project. */
export function updateTask(
  context: RepositoryContext,
  taskId: string,
  changes: Partial<TaskFields> & { projectId?: string; parentTaskId?: string | null },
) {
  return context.transaction(async (ctx) => {
    const tasks = taskRepository(ctx);
    const { projectId, parentTaskId, labelIds, ...fields } = changes;
    const probe = await requireTaskWrite(ctx, taskId);
    let task = probe.task;
    const moving = projectId !== undefined || parentTaskId !== undefined;
    task = await updateTaskFields(ctx, probe, moving ? fields : { ...fields, labelIds });
    if (!moving) return task;
    const destination = projectId ?? task.projectEntityId;
    let parent = parentTaskId;
    if (parent === undefined)
      parent = destination === task.projectEntityId ? task.parentTaskEntityId : null;
    // move claims both containers and checks the task again after those claims.
    const moved = await tasks.move(taskId, task.projectEntityId, destination, parent);
    task = { ...task, ...moved };
    return labelIds === undefined
      ? task
      : updateTaskFields(
          ctx,
          {
            task,
            hasVariantCatalog:
              destination === probe.task.projectEntityId ? probe.hasVariantCatalog : undefined,
          },
          { labelIds },
        );
  });
}
