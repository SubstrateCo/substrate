import { setArchived } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { recordActivities } from "../activity/activity";

/** Table ownership is required for archive and restore from the Tables app. */
export function archiveTable(context: RepositoryContext, tableId: string, archived: boolean) {
  return context.transaction(async (ctx) => {
    const access = await ctx.authorize(tableId, "archive", { type: "table" });
    if (await setArchived(ctx, access, archived)) {
      await recordActivities(
        ctx,
        [{ entityId: tableId, action: archived ? "archived" : "restored" }],
        [access],
        () => ["detail", "rows", "activity", "related"],
      );
    }
    return { tableId, archived };
  });
}
