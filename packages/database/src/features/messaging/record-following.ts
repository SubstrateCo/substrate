import { realtimeKeys, recordHint } from "@substrate/contracts/realtime";
import { discussionTypes } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { writeMembers } from "./conversations/members";
import { sourceThreadDiscussion } from "./discussion-target";
import { discussionOf, ensureDiscussion } from "./discussions";
import { messagingMessages, messagingParticipants } from "./schema";
import { createMessagingService } from "./service";
import { mentionsActor } from "./threads/following";
import { and, eq, exists, isNotNull, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

type Value = string | SQLWrapper;

/**
 * The actor's own choice in the record's discussion: a live member row with a notification level.
 * Level "all" follows the record; any other level unfollows it.
 */
function recordChoice(db: DatabaseExecutor, conversationId: string, actorEntityId: Value) {
  const chosen = alias(messagingParticipants, "record_follow_choice");
  return db
    .select({ following: sql<boolean>`${chosen.notificationLevel} = 'all'` })
    .from(chosen)
    .where(
      and(
        eq(chosen.conversationId, conversationId),
        eq(chosen.actorEntityId, actorEntityId),
        isNull(chosen.leftAt),
        isNotNull(chosen.notificationLevel),
      ),
    );
}

/**
 * Whether the actor follows a record and gets its discussion's comments. Their own choice wins.
 * Otherwise the record's responsible person and creator follow it, and so do the discussion's
 * live members and the people mentioned in it. `conversationId` is the record's discussion, or
 * null while it has none. Notifications and the person's follow state both use this rule; the
 * caller still checks that the person can read the record.
 */
export function recordFollowed(
  db: DatabaseExecutor,
  record: { entityId: string; conversationId: string | null },
  actorEntityId: Value,
) {
  const subject = alias(entities, "followed_record");
  const member = alias(messagingParticipants, "record_follow_member");
  const mention = alias(messagingMessages, "record_follow_mention");
  const { conversationId } = record;
  const implicit = or(
    exists(
      db
        .select({ one: sql`1` })
        .from(subject)
        .where(
          and(
            eq(subject.entityId, record.entityId),
            or(
              eq(subject.responsibleActorEntityId, actorEntityId),
              eq(subject.createdByActorEntityId, actorEntityId),
            ),
          ),
        ),
    ),
    conversationId
      ? exists(
          db
            .select({ one: sql`1` })
            .from(member)
            .where(
              and(
                eq(member.conversationId, conversationId),
                eq(member.actorEntityId, actorEntityId),
                isNull(member.leftAt),
              ),
            ),
        )
      : undefined,
    conversationId
      ? exists(
          db
            .select({ one: sql`1` })
            .from(mention)
            .where(
              and(
                eq(mention.conversationId, conversationId),
                isNull(mention.deletedAt),
                mentionsActor(mention.mentionedActorIds, actorEntityId),
              ),
            ),
        )
      : undefined,
  );
  if (!conversationId) return sql<boolean>`(${implicit})`;
  return sql<boolean>`coalesce((${recordChoice(db, conversationId, actorEntityId)}), ${implicit})`;
}

/** The people in the scope's workspace who follow the record. The caller checks their access. */
export async function recordFollowers(ctx: RepositoryContext, entityId: string) {
  const conversationId = await discussionOf(ctx, entityId);
  const rows = await ctx.db
    .select({ actorEntityId: actors.entityId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.type, "human"),
        recordFollowed(ctx.db, { entityId, conversationId }, actors.entityId),
      ),
    );
  return rows.map((row) => row.actorEntityId);
}

/** Whether the person follows the record, and whether by their own choice. People only. */
export async function recordFollowing(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  entityId: string,
): Promise<{ following: boolean; explicit: boolean }> {
  if (scope.actorEntityId) throw new AccessDeniedError();
  await ctx.requireAccess(entityId, "view", { type: discussionTypes });
  const conversationId = await discussionOf(ctx, entityId);
  const fixed = conversationId ? undefined : await sourceThreadDiscussion(ctx, scope, entityId);
  if (fixed) {
    if (!fixed.conversationId || !fixed.threadId) throw new AccessDeniedError();
    return createMessagingService(ctx.db, scope).threadFollowing(
      fixed.conversationId,
      fixed.threadId,
    );
  }
  const actor = ctx.scope.actorEntityId;
  const [state] = await ctx.db.execute<{ following: boolean; explicit: boolean }>(sql`SELECT
    ${recordFollowed(ctx.db, { entityId, conversationId }, actor)} AS following,
    ${conversationId ? exists(recordChoice(ctx.db, conversationId, actor)) : sql`false`} AS explicit`);
  return { following: state!.following, explicit: state!.explicit };
}

/**
 * Follows or unfollows a record until the person changes it again. The choice is the person's
 * notification level in the record's discussion, which opens on first use: "all" follows, and
 * "mentions" unfollows but keeps direct mentions. The member row grants no access.
 */
export async function setRecordFollowing(
  context: RepositoryContext,
  scope: SessionIdentity,
  entityId: string,
  following: boolean,
) {
  if (scope.actorEntityId) throw new AccessDeniedError();
  return context.transaction(async (ctx) => {
    const { entity } = await ctx.requireAccess(entityId, "view", { type: discussionTypes });
    const existing = await discussionOf(ctx, entityId);
    const fixed = existing ? undefined : await sourceThreadDiscussion(ctx, scope, entityId);
    if (fixed) {
      if (!fixed.conversationId || !fixed.threadId) throw new AccessDeniedError();
      return createMessagingService(ctx.db, scope).setThreadFollowing(
        fixed.conversationId,
        fixed.threadId,
        following,
      );
    }
    const actorEntityId = ctx.scope.actorEntityId;
    if (existing) {
      const [choice] = await recordChoice(ctx.db, existing, actorEntityId);
      if (choice?.following === following) return { following, explicit: true };
    }
    const conversationId = existing ?? (await ensureDiscussion(ctx, entityId));
    await writeMembers(
      ctx.db,
      conversationId,
      [{ entityId: actorEntityId, type: "human", organizationId: ctx.scope.organizationId }],
      "join",
    );
    await ctx.db
      .update(messagingParticipants)
      .set({ notificationLevel: following ? "all" : "mentions" })
      .where(
        and(
          eq(messagingParticipants.conversationId, conversationId),
          eq(messagingParticipants.actorEntityId, actorEntityId),
        ),
      );
    ctx.effects.hint({
      audience: realtimeKeys.user(scope.userId),
      domain: "notification-preferences",
    });
    ctx.effects.hint({
      ...recordHint(ctx.scope.organizationId, entity, ["discussion"]),
      audience: realtimeKeys.actor(ctx.scope.organizationId, actorEntityId),
    });
    return { following, explicit: true };
  });
}
