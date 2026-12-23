import { atLeast } from "@substrate/contracts/access/levels";

import { entityGrants } from "../../core/permissions/schema";
import type {
  AuthorizedAccess,
  PermissionLevel,
  RepositoryContext,
} from "../../core/repository-context";
import { changeResourceAccess } from "./access-changes";
import { and, eq } from "drizzle-orm";

/** An approval never downgrades a grant given while the request was waiting. */
export async function approveResourceAccess(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  input: { actorEntityId: string; level: PermissionLevel },
) {
  const [existing] = await ctx.db
    .select({ level: entityGrants.level })
    .from(entityGrants)
    .where(
      and(
        eq(entityGrants.organizationId, ctx.scope.organizationId),
        eq(entityGrants.entityId, access.entity.entityId),
        eq(entityGrants.actorEntityId, input.actorEntityId),
      ),
    );
  if (atLeast(existing?.level, input.level)) return;
  return changeResourceAccess(ctx, access, input);
}
