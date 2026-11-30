import { realtimeKeys } from "@substrate/contracts/realtime";

import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { workHint } from "../realtime/routing";
import { projects } from "./schema";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

/** Call after claiming structural ownership or organization cleanup authority, in that transaction. */
export async function setProjectArchived(
  ctx: RepositoryContext,
  entityId: string,
  archived: boolean,
) {
  const [changed] = await ctx.db
    .update(projects)
    .set(
      archived
        ? { archivedAt: new Date(), archivedByActorEntityId: ctx.scope.actorEntityId }
        : { archivedAt: null, archivedByActorEntityId: null },
    )
    .where(
      and(
        eq(projects.organizationId, ctx.scope.organizationId),
        eq(projects.entityId, entityId),
        archived ? isNull(projects.archivedAt) : isNotNull(projects.archivedAt),
      ),
    )
    .returning();
  if (!changed) return;
  await ctx.touch(entityId);
  ctx.effects.hint(workHint(ctx.scope.organizationId, entityId));
  ctx.effects.hint(workHint(ctx.scope.organizationId, entityId, [], "context"));
}

/** The archive-first rule applies to resource owners and organization cleanup alike. */
export async function deleteArchivedProject(ctx: RepositoryContext, entityId: string) {
  const [project] = await ctx.db
    .select({ archivedAt: projects.archivedAt })
    .from(projects)
    .where(
      and(eq(projects.organizationId, ctx.scope.organizationId), eq(projects.entityId, entityId)),
    );
  if (!project) throw new AccessDeniedError();
  if (!project.archivedAt) throw new ValidationError("Archive the project first.");
  ctx.effects.hint({
    audience: realtimeKeys.organization(ctx.scope.organizationId),
    domain: "access",
  });
  await ctx.db
    .update(entities)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.accessEntityId, entityId),
      ),
    );
}
