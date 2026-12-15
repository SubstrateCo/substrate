import { requireUnarchived } from "../../../core/entities/archive";
import type { RepositoryContext, PermissionLevel } from "../../../core/repository-context";
import { changeResourceAccess } from "../../notifications/access-changes";

export function crmSharing(context: RepositoryContext) {
  async function change(entityId: string, actorEntityId: string, level?: PermissionLevel) {
    return context.transaction(async (ctx) => {
      const access = await ctx.requireStructuralAccess(entityId, "owner", { type: "deal" });
      requireUnarchived(access.entity);
      await changeResourceAccess(ctx, access, { actorEntityId, level });
      return { entityId };
    });
  }
  return {
    share: (entityId: string, actorEntityId: string, level: PermissionLevel) =>
      change(entityId, actorEntityId, level),
    revoke: (entityId: string, actorEntityId: string) => change(entityId, actorEntityId),
  };
}
