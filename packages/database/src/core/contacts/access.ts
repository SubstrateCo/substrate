import { AccessDeniedError } from "../../errors";
import { permissionActorEntityId } from "../actors/access";
import { actors } from "../actors/schema";
import { organizationAdminCondition } from "../permissions/visibility";
import type { RepositoryContext } from "../repository-context";
import { interactionRecordProjection } from "./interactions/objects";
import { workspaceContacts } from "./workspace";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";

/** An interaction the actor can edit. Interactions are shared with every member. */
export async function requireInteraction(
  ctx: RepositoryContext,
  id: string,
  action: "edit" | "delete" = "edit",
) {
  const access = await ctx.authorize(id, action, { type: "contact_interaction" });
  const { contactInteractions } = workspaceContacts(ctx.scope.organizationId);
  const [interaction] = await ctx.db
    .select(interactionRecordProjection(ctx.scope.organizationId))
    .from(contactInteractions)
    .where(
      and(
        eq(contactInteractions.organizationId, ctx.scope.organizationId),
        eq(contactInteractions.entityId, id),
      ),
    );
  if (!interaction) throw new AccessDeniedError();
  return { interaction, access };
}

export function deletableAuthorCondition(ctx: RepositoryContext, authorEntityId: SQLWrapper) {
  const { scope } = ctx;
  return sql`(${organizationAdminCondition(scope)} OR ${permissionActorEntityId(scope)} = ${permissionActorEntityId(
    { organizationId: scope.organizationId, actorEntityId: authorEntityId },
  )})`;
}

export async function canDeleteInteraction(ctx: RepositoryContext, entityId: string) {
  const { contactInteractions } = workspaceContacts(ctx.scope.organizationId);
  const [row] = await ctx.db
    .select({ id: actors.entityId })
    .from(contactInteractions)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, contactInteractions.organizationId),
        eq(actors.entityId, contactInteractions.createdByActorEntityId),
      ),
    )
    .where(
      and(
        eq(contactInteractions.organizationId, ctx.scope.organizationId),
        eq(contactInteractions.entityId, entityId),
        deletableAuthorCondition(ctx, actors.entityId),
      ),
    );
  return !!row;
}

export async function deletableAuthors(ctx: RepositoryContext, authorIds: string[]) {
  const ids = [...new Set(authorIds)];
  if (!ids.length) return new Set<string>();
  const { scope } = ctx;
  const rows = await ctx.db
    .select({ id: actors.entityId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, scope.organizationId),
        inArray(actors.entityId, ids),
        deletableAuthorCondition(ctx, actors.entityId),
      ),
    );
  return new Set(rows.map((row) => row.id));
}
