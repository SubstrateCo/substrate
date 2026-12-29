import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { visibleConversations } from "../messaging/access";
import { messagingConversations } from "../messaging/schema";
import { and, eq, isNull, sql } from "drizzle-orm";

/** Requires the joined channel entity. History follows owner membership, not management grants. */
export function inboxChannelReadable(ctx: RepositoryContext, ownerId: string) {
  return and(
    eq(messagingConversations.organizationId, ctx.scope.organizationId),
    eq(messagingConversations.kind, "channel"),
    isNull(entities.archivedAt),
    isNull(entities.deletedAt),
    // An agent's participant row never grants access independently of its owner.
    visibleConversations(ctx.db, {
      organizationId: ctx.scope.organizationId,
      userId: sql`(SELECT user_id FROM ${actors}
        WHERE organization_id = ${ctx.scope.organizationId} AND entity_id = ${ownerId}::uuid)`,
    }),
  );
}
