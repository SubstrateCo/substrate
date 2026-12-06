import { setArchived } from "../../../core/entities/archive";
import type { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { crmRecordAccess } from "../access/record-access";
import { crmDeals } from "../schema";
import { sql } from "drizzle-orm";

/** Call with the deal verified for edit or organization cleanup in the current transaction. */
export async function archiveDeal(
  ctx: RepositoryContext,
  entity: typeof entities.$inferSelect,
  archived: boolean,
) {
  if (entity.entityType !== "deal") throw new ValidationError("Choose a deal to archive.");
  const { target, changed } = crmRecordAccess(ctx);
  // Already in that state: nothing to write and nothing for readers to refresh.
  if (!(await setArchived(ctx, { entity }, archived))) return;
  // A deal's version changes with its archive state, so stale edits fail.
  await ctx.db
    .update(crmDeals)
    .set({ version: sql`${crmDeals.version} + 1` })
    .where(target(crmDeals, entity.entityId));
  await ctx.touch(entity.entityId);
  changed(ctx, entity);
  await recordActivity(
    ctx,
    { entityId: entity.entityId, action: archived ? "archived" : "restored" },
    { entity },
  );
}
