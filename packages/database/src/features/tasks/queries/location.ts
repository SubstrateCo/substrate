import type { RepositoryContext } from "../../../core/repository-context";
import { workspaceTasks } from "../tasks.schema";
import { and, eq } from "drizzle-orm";

/** A readable task's current project, without its description or archive state. */
export async function queryTaskLocation(ctx: RepositoryContext, entityId: string) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const [row] = await ctx.db
    .select({ projectEntityId: tasks.projectEntityId })
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ctx.scope.organizationId),
        eq(tasks.entityId, entityId),
        ctx.readable(tasks.entityId, "view", "task"),
      ),
    );
  if (!row) return ctx.deny(entityId, "view", { type: "task" });
  return row;
}
