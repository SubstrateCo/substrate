import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";
import { isAccessNotification } from "@substrate/contracts/notifications/alerts";
import { attentionHint, realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { readableCondition } from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import { visibleConversations } from "../messaging/access";
import { recordFollowers } from "../messaging/record-following";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { notifications } from "./schema";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

type Kind = typeof notifications.$inferInsert.kind;
type Recipient = { actorEntityId: string } | { userId: string };
type Target =
  | { entityId: string; eventKey: string }
  | {
      messageId: string;
      threadId: string | null;
      conversationId: string;
      conversationOrganizationId: string;
      eventKey: string;
    };

/**
 * Reads the unread assignment alerts about a record: everyone's when its work ends, or only
 * `recipientActorEntityId`'s when that person stops being responsible for it.
 */
export async function readAssignmentAlerts(
  ctx: RepositoryContext,
  entityId: string | string[],
  recipientActorEntityId?: string,
) {
  const read = await ctx.db
    .update(notifications)
    .set({ readAt: sql`now()`, pushDueAt: null })
    .where(
      and(
        eq(notifications.organizationId, ctx.scope.organizationId),
        Array.isArray(entityId)
          ? inArray(notifications.entityId, entityId)
          : eq(notifications.entityId, entityId),
        eq(notifications.kind, "assignment"),
        isNull(notifications.readAt),
        recipientActorEntityId
          ? eq(notifications.recipientActorEntityId, recipientActorEntityId)
          : undefined,
      ),
    )
    .returning({
      organizationId: notifications.organizationId,
      actorId: notifications.recipientActorEntityId,
      userId: sql<string | null>`(SELECT ${actors.userId} FROM ${actors}
        WHERE ${actors.organizationId} = ${notifications.organizationId}
          AND ${actors.entityId} = ${notifications.recipientActorEntityId})`,
    });
  for (const row of read) {
    ctx.effects.hint({
      audience: realtimeKeys.actor(row.organizationId, row.actorId),
      domain: "notifications",
      scope: "read",
    });
    if (row.userId) ctx.effects.hint(attentionHint(row.userId, row.organizationId));
  }
}

/**
 * Tells people in the feed, without an alert, that a record closed or was taken from them:
 * `recipients` when given, else the record's followers. The actor is never told, and notify()
 * keeps only the people who can read the record. `activityId` is the change's activity event,
 * which names its actor.
 */
export async function notifyRecordUpdate(
  ctx: RepositoryContext,
  entityId: string,
  activityId: string,
  recipients?: string[],
) {
  const people = (recipients ?? (await recordFollowers(ctx, entityId))).filter(
    (actorEntityId) => actorEntityId !== ctx.scope.actorEntityId,
  );
  if (!people.length) return;
  await notify(
    ctx,
    [{ kind: "update", recipients: people.map((actorEntityId) => ({ actorEntityId })) }],
    { entityId, eventKey: activityId },
    {
      activityId,
      actor: {
        organizationId: ctx.scope.organizationId,
        entityId: ctx.scope.actorEntityId,
      },
    },
  );
}

export async function notify(
  ctx: RepositoryContext,
  groups: { kind: Kind; recipients: Recipient[] }[],
  target: Target,
  {
    seenBy = [],
    reactionActor,
    reactionEmoji,
    actor,
    activityId,
    accessRequestId,
  }: {
    seenBy?: string[];
    reactionActor?: { organizationId: string; entityId: string };
    reactionEmoji?: string;
    actor?: { organizationId: string; entityId: string };
    activityId?: string;
    accessRequestId?: string;
  } = {},
) {
  const recipients = groups.flatMap((group) => group.recipients);
  if (!recipients.length) return [];
  const actorIdsOf = (rows: Recipient[]) =>
    rows.flatMap((row) => ("actorEntityId" in row ? [row.actorEntityId] : []));
  const userIdsOf = (rows: Recipient[]) =>
    "entityId" in target ? [] : rows.flatMap((row) => ("userId" in row ? [row.userId] : []));
  const actorIds = actorIdsOf(recipients);
  const userIds = userIdsOf(recipients);
  const matches = groups.flatMap((group) => {
    const named = or(
      actorIdsOf(group.recipients).length
        ? inArray(actors.entityId, actorIdsOf(group.recipients))
        : undefined,
      userIdsOf(group.recipients).length
        ? inArray(actors.userId, userIdsOf(group.recipients))
        : undefined,
    );
    return named ? [sql`WHEN ${named} THEN ${group.kind}::text`] : [];
  });
  const kind = matches.length ? sql<Kind>`CASE ${sql.join(matches, sql` `)} END` : sql<Kind>`NULL`;
  // Insert-select lists every column in table order. The id, creation time and push attempts
  // repeat the column defaults.
  const readAt = seenBy.length
    ? sql<Date | null>`CASE WHEN ${inArray(actors.entityId, seenBy)} THEN now() END`
    : sql<Date | null>`NULL::timestamptz`;
  const silent = groups.every(
    (group) =>
      group.kind === "reaction" || group.kind === "update" || isAccessNotification(group.kind),
  );
  const pushDueAt = silent
    ? sql<Date | null>`NULL::timestamptz`
    : sql<Date | null>`CASE WHEN ${readAt} IS NULL
    AND (${kind}) NOT IN ('reaction', 'update', 'access_granted', 'access_changed', 'access_removed') THEN now() END`;
  const resolvedActor =
    actor ??
    reactionActor ??
    (ctx.scope.actorEntityId
      ? { organizationId: ctx.scope.organizationId, entityId: ctx.scope.actorEntityId }
      : undefined);
  const groupKey =
    "entityId" in target
      ? sql<NotificationGroupKey>`${`entity:${target.entityId}`}::text`
      : sql<NotificationGroupKey>`CASE WHEN (${kind}) = 'reaction'
          THEN ${`reaction:${target.messageId}:${reactionEmoji ?? ""}`}::text
          ELSE ${`thread:${target.threadId ?? target.messageId}`}::text
        END`;
  const candidates = ctx.db
    .select({
      id: sql<string>`uuidv7()`.as("id"),
      organizationId: actors.organizationId,
      recipientActorEntityId: actors.entityId,
      kind: kind.as("kind"),
      eventKey: sql<string>`${target.eventKey}::text`.as("event_key"),
      entityId: sql<string | null>`${"entityId" in target ? target.entityId : null}::uuid`.as(
        "entity_id",
      ),
      messageId: sql<string | null>`${"messageId" in target ? target.messageId : null}::uuid`.as(
        "message_id",
      ),
      readAt: readAt.as("read_at"),
      createdAt: sql<Date>`now()`.as("created_at"),
      pushDueAt: pushDueAt.as("push_due_at"),
      pushAttempts: sql<number>`0`.as("push_attempts"),
      reactionActorOrganizationId: sql<
        string | null
      >`${reactionActor?.organizationId ?? null}::text`.as("reaction_actor_organization_id"),
      reactionActorEntityId: sql<string | null>`${reactionActor?.entityId ?? null}::uuid`.as(
        "reaction_actor_entity_id",
      ),
      reactionEmoji: sql<string | null>`${reactionEmoji ?? null}::text`.as("reaction_emoji"),
      groupKey: groupKey.as("group_key"),
      actorOrganizationId: sql<string | null>`${resolvedActor?.organizationId ?? null}::text`.as(
        "actor_organization_id",
      ),
      actorEntityId: sql<string | null>`${resolvedActor?.entityId ?? null}::uuid`.as(
        "actor_entity_id",
      ),
      activityId: sql<string | null>`${activityId ?? null}::uuid`.as("activity_id"),
      accessRequestId: sql<string | null>`${accessRequestId ?? null}::uuid`.as("access_request_id"),
    })
    .from(actors)
    .innerJoin(user, and(eq(user.id, actors.userId), eq(user.emailVerified, true)))
    .innerJoin(
      entities,
      and(
        eq(entities.entityId, actors.entityId),
        eq(entities.organizationId, actors.organizationId),
      ),
    )
    .where(
      and(
        eq(actors.type, "human"),
        activeActorCondition(),
        isNull(entities.deletedAt),
        or(
          actorIds.length ? inArray(actors.entityId, actorIds) : undefined,
          userIds.length ? inArray(actors.userId, userIds) : undefined,
        ),
        "entityId" in target
          ? and(
              eq(actors.organizationId, ctx.scope.organizationId),
              actorIds.length
                ? and(
                    inArray(actors.entityId, actorIds),
                    or(
                      sql`(${kind}) IN ('access_removed', 'access_denied')`,
                      readableCondition(
                        {
                          organizationId: ctx.scope.organizationId,
                          actorEntityId: actors.entityId,
                        },
                        sql`${target.entityId}::uuid`,
                      ),
                    ),
                  )
                : sql`false`,
            )
          : sql`((${kind}) IN ('mention', 'reaction') OR EXISTS (SELECT 1 FROM ${messagingMessages}
             WHERE ${messagingMessages.id} = ${target.threadId ?? target.messageId}::uuid
               AND ${messagingMessages.settledAt} IS NULL))
            AND EXISTS (SELECT 1 FROM ${messagingConversations}
            LEFT JOIN ${messagingParticipants} ON ${messagingParticipants.conversationId} = ${messagingConversations.id}
              AND ${messagingParticipants.actorEntityId} = ${actors.entityId}
            WHERE ${messagingConversations.id} = ${target.conversationId}::uuid
              AND ${visibleConversations(ctx.db, { userId: actors.userId, organizationId: actors.organizationId })}
              AND (${actors.organizationId} = ${target.conversationOrganizationId}
                OR ${messagingParticipants.actorEntityId} IS NOT NULL))`,
      ),
    );
  const insert = ctx.db.insert(notifications).select(candidates).onConflictDoNothing().returning({
    organizationId: notifications.organizationId,
    actorId: notifications.recipientActorEntityId,
    readAt: notifications.readAt,
  });
  // The recipient's account rides on the insert, so their attention hint costs no read.
  return ctx.effects.notify(
    async () =>
      (
        await ctx.db.execute<{
          organizationId: string;
          actorId: string;
          readAt: string | null;
          userId: string | null;
        }>(sql`WITH inserted AS ${insert}
        SELECT inserted.organization_id AS "organizationId",
          inserted.recipient_actor_entity_id AS "actorId", inserted.read_at AS "readAt",
          ${actors.userId} AS "userId"
        FROM inserted JOIN ${actors} ON ${actors.organizationId} = inserted.organization_id
          AND ${actors.entityId} = inserted.recipient_actor_entity_id`)
      ).flatMap(({ readAt, ...row }) => (readAt ? [] : [row])),
    !silent,
  );
}
