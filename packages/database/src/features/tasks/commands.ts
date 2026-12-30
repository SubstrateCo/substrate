import type { RepositoryContext } from "../../core/repository-context";
import type { TaskFields } from "./contracts";
import { taskLifecycle } from "./lifecycle/lifecycle";
import { requireTaskWrite, updateTaskFields } from "./repository";

export function updateTask(
  context: RepositoryContext,
  taskId: string,
  changes: Partial<TaskFields> & { projectId?: string; parentTaskId?: string | null },
) {
  return context.transaction(async (ctx) => {
    const { projectId, parentTaskId, ...fields } = changes;
    const probe = await requireTaskWrite(ctx, taskId);
    const task = await updateTaskFields(ctx, probe, fields);
    if (projectId === undefined && parentTaskId === undefined) return task;
    const destination = projectId ?? task.projectEntityId;
    const sameProject = destination === task.projectEntityId;
    const parent =
      parentTaskId === undefined && sameProject ? task.parentTaskEntityId : (parentTaskId ?? null);
    // move claims both containers and checks the task again after those claims.
    const moved = await taskLifecycle(ctx).move(taskId, task.projectEntityId, destination, parent);
    return { ...task, ...moved };
  });
}
