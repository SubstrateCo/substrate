import type { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { recordActivity } from "../activity/record-activity";
import { crmRecordAccess } from "./access/record-access";
import { crmAccounts, crmDeals } from "./schema";
import { and, isNull, isNotNull, sql } from "drizzle-orm";

/** Call with the entity verified for edit or organization cleanup in the current transaction. */
export async function archiveCrmRecord(
  ctx: RepositoryContext,
  entity: typeof entities.$inferSelect,
  archived: boolean,
) {
  if (entity.entityType !== "account" && entity.entityType !== "deal")
    throw new ValidationError("This record cannot be archived in CRM.");
  const { target, changed } = crmRecordAccess(ctx);
  const table = entity.entityType === "account" ? crmAccounts : crmDeals;
  const archivedAt = archived ? new Date() : null;
  const set =
    entity.entityType === "account"
      ? { archivedAt }
      : { archivedAt, version: sql`${crmDeals.version} + 1` };
  await ctx.touch(entity.entityId);
  const [flipped] = await ctx.db
    .update(table)
    .set(set)
    .where(
      and(
        target(table, entity.entityId),
        archived ? isNull(table.archivedAt) : isNotNull(table.archivedAt),
      ),
    )
    .returning({ entityId: table.entityId });
  if (!flipped) await ctx.db.update(table).set(set).where(target(table, entity.entityId));
  changed(ctx, entity.entityId);
  if (flipped)
    await recordActivity(
      ctx,
      { entityId: entity.entityId, action: archived ? "archived" : "restored" },
      { entity },
    );
}
