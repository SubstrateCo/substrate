import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { ensureDiscussion } from "../messaging/discussions";
import { taskRepository } from "./repository";

/** The task's discussion, when the caller names the project the task must still be in. */
export function ensureTaskDiscussion(
  context: RepositoryContext,
  taskId: string,
  expectedProjectEntityId?: string,
) {
  return context.transaction(async (ctx) => {
    const task = await taskRepository(ctx).get(taskId, "view");
    if (expectedProjectEntityId && task.projectEntityId !== expectedProjectEntityId)
      throw new AccessDeniedError();
    return ensureDiscussion(ctx, taskId);
  });
}
