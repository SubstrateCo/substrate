import type { RepositoryContext } from "../../core/repository-context";
import type { TaskFields } from "./contracts";
import { taskLifecycle } from "./lifecycle/lifecycle";
import { requireTaskWrite, updateTaskFields } from "./repository";

/** Fields precede a move; labels always belong to the destination project. */
export function updateTask(
  context: RepositoryContext,
  taskId: string,
  changes: Partial<TaskFields> & { projectId?: string; parentTaskId?: string | null },
) {
  return context.transaction(async (ctx) => {
    const { projectId, parentTaskId, labelIds, ...fields } = changes;
    const probe = await requireTaskWrite(ctx, taskId);
    if (projectId === undefined && parentTaskId === undefined)
      return updateTaskFields(ctx, probe, { ...fields, labelIds });

    const task = await updateTaskFields(ctx, probe, fields);
    const destination = projectId ?? task.projectEntityId;
    const sameProject = destination === task.projectEntityId;
    const parent =
      parentTaskId === undefined && sameProject ? task.parentTaskEntityId : (parentTaskId ?? null);
    // move claims both containers and checks the task again after those claims.
    const moved = await taskLifecycle(ctx).move(taskId, task.projectEntityId, destination, parent);
    const updated = { ...task, ...moved };
    if (labelIds === undefined) return updated;
    return updateTaskFields(
      ctx,
      { task: updated, hasVariantCatalog: sameProject ? probe.hasVariantCatalog : undefined },
      { labelIds },
    );
  });
}
