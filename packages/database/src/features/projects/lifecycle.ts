import type { RealtimeAudience } from "@substrate/contracts/realtime";

import { setArchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { readerHints, workHint } from "../realtime/routing";
import { deleteContainerRecords } from "../resources/deleted-records";
import { and, eq } from "drizzle-orm";

/** Call after claiming structural ownership or organization cleanup authority, in that transaction. */
export async function setProjectArchived(
  ctx: RepositoryContext,
  entityId: string,
  archived: boolean,
) {
  const [entity] = await ctx.db
    .select()
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.entityId, entityId),
        eq(entities.entityType, "project"),
      ),
    );
  if (!entity) throw new AccessDeniedError();
  if (!(await setArchived(ctx, { entity }, archived))) return;
  ctx.effects.hint(workHint(ctx.scope.organizationId, entityId));
  ctx.effects.hint(workHint(ctx.scope.organizationId, entityId, [], "context"));
}

/** The archive-first rule applies to resource owners and organization cleanup alike. */
export async function deleteArchivedProject(ctx: RepositoryContext, entityId: string) {
  const [project] = await ctx.db
    .select({ archivedAt: entities.archivedAt })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.entityId, entityId),
        eq(entities.entityType, "project"),
      ),
    );
  if (!project) throw new AccessDeniedError();
  if (!project.archivedAt) throw new ValidationError("Archive the project first.");
  // Only the project's readers lose it. Read them now: once it is deleted, it has none.
  const access = (audience: Readonly<RealtimeAudience>) => ({
    audience,
    domain: "access" as const,
  });
  ctx.effects.replay(await readerHints(ctx.db, ctx.scope.organizationId, entityId, access));
  await deleteContainerRecords(ctx, entityId);
}
