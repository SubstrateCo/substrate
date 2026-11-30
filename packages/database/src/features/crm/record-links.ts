import { realtimeKeys } from "@substrate/contracts/realtime";

import { contacts } from "../../core/contacts/schema";
import { linkRepository } from "../../core/links/repository";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/record-activity";
import { contextTargetsOf } from "../context/target-page";
import { archivedRecordMessage } from "./access/record-access";
import { crmAccounts, crmDeals } from "./schema";
import { and, eq } from "drizzle-orm";

async function sourceAccess(ctx: RepositoryContext, entityId: string, edit: boolean) {
  const crmSources = ["account", "deal", "contact", "contact_interaction"] as const;
  const access = await ctx.requireAccess(entityId, edit ? "edit" : "view", {
    type: edit ? crmSources : [...crmSources, "project", "task"],
  });
  const type = access.entity.entityType;
  if (!(await contextTargetsOf(ctx, [entityId])).has(entityId)) throw new AccessDeniedError();
  if (edit) {
    let table: typeof crmAccounts | typeof crmDeals | typeof contacts = contacts;
    if (type === "account") table = crmAccounts;
    if (type === "deal") table = crmDeals;
    const record = type === "contact_interaction" ? access.entity.accessEntityId : entityId;
    const [row] = await ctx.db
      .select({ archivedAt: table.archivedAt })
      .from(table)
      .where(and(eq(table.organizationId, ctx.scope.organizationId), eq(table.entityId, record)));
    if (row?.archivedAt) throw new ValidationError(archivedRecordMessage);
  }
  return access;
}

export function crmRecordLinks(context: RepositoryContext) {
  return {
    async recordLinks(entityId: string) {
      const access = await sourceAccess(context, entityId, false);
      const links = await linkRepository(context).list(entityId, { limit: 100 }, access);
      const related = links.filter((link) => link.relationType === "related_to");
      const ids = related.map((link) =>
        link.sourceEntityId === entityId ? link.targetEntityId : link.sourceEntityId,
      );
      const targets = await contextTargetsOf(context, ids);
      return related.flatMap((link, index) => {
        const id = ids[index]!;
        const target = targets.get(id);
        return target ? [{ id: link.id, entityId: id, ...target }] : [];
      });
    },
    async changeRecordLink(entityId: string, otherEntityId: string, remove: boolean) {
      return context.transaction(async (ctx) => {
        const access = await sourceAccess(ctx, entityId, true);
        const targets = await contextTargetsOf(ctx, [otherEntityId]);
        if (!targets.has(otherEntityId)) throw new AccessDeniedError();
        const links = linkRepository(ctx);
        const input = { entityId, otherEntityId };
        if (remove) await links.remove(input);
        else await links.create(input);
        for (const id of [entityId, otherEntityId])
          ctx.effects.hint({
            audience: realtimeKeys.entity(ctx.scope.organizationId, id),
            domain: "context",
          });
        await recordActivity(ctx, {
          entityId:
            access.entity.entityType === "contact_interaction"
              ? access.entity.accessEntityId
              : entityId,
          action: remove ? "context_unlinked" : "context_linked",
          relatedEntityId: otherEntityId,
        });
        return { entityId, otherEntityId };
      });
    },
  };
}
