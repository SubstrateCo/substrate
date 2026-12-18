import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";

import { linkRepository, requireLinkEnds } from "../../../core/links/repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { recordActivity } from "../../activity/activity";

/** People link readable context records without changing either end's access. */
export function contextRecordLinks(context: RepositoryContext) {
  return {
    async changeRecordLink(entityId: string, otherEntityId: string, remove: boolean) {
      return context.transaction(async (ctx) => {
        const input = { entityId, otherEntityId };
        const ends = await requireLinkEnds(ctx, input, { type: contextEntityTypes });
        const [access, other] = ends;
        const links = linkRepository(ctx);
        const changed = remove
          ? await links.remove(input, ends)
          : (await links.create(input, ends), true);
        if (changed)
          await recordActivity(
            ctx,
            {
              entityId: access.entity.entityId,
              action: remove ? "context_unlinked" : "context_linked",
              relatedEntityId: otherEntityId,
            },
            access,
          );
        // SAFETY: requireLinkEnds filtered both ends to contextEntityTypes.
        return {
          entityId,
          entityType: access.entity.entityType as ContextEntityType,
          otherEntityId,
          otherEntityType: other.entity.entityType as ContextEntityType,
        };
      });
    },
  };
}
