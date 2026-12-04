import { contextEntityTypes } from "@substrate/contracts/context/input";

import { requireUnarchived, requireUnarchivedId } from "../../../core/entities/archive";
import { linkRepository } from "../../../core/links/repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { contextTargetsOf } from "../target-page";

async function sourceAccess(ctx: RepositoryContext, entityId: string) {
  const access = await ctx.requireAccess(entityId, "edit", { type: contextEntityTypes });
  if (!(await contextTargetsOf(ctx, [entityId])).has(entityId)) throw new AccessDeniedError();
  if (access.entity.accessEntityId !== entityId)
    await requireUnarchivedId(ctx, access.entity.accessEntityId);
  else requireUnarchived(access.entity);
  return access;
}

/** People link readable context records without changing either end's access. */
export function contextRecordLinks(context: RepositoryContext) {
  return {
    async changeRecordLink(entityId: string, otherEntityId: string, remove: boolean) {
      return context.transaction(async (ctx) => {
        const access = await sourceAccess(ctx, entityId);
        const targets = await contextTargetsOf(ctx, [otherEntityId]);
        if (!targets.has(otherEntityId)) throw new AccessDeniedError();
        const links = linkRepository(ctx);
        const input = { entityId, otherEntityId };
        if (remove) await links.remove(input);
        else await links.create(input);
        await recordActivity(ctx, {
          entityId: access.entity.entityId,
          action: remove ? "context_unlinked" : "context_linked",
          relatedEntityId: otherEntityId,
        });
        return {
          entityId,
          entityType: access.entity.entityType,
          otherEntityId,
          otherEntityType: targets.get(otherEntityId)!.entityType,
        };
      });
    },
  };
}
