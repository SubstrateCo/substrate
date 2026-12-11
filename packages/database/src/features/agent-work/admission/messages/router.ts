import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { messageEntityReferences } from "../../../context/schema";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { conversationPairKey, visibleConversationPairs } from "../../subscriptions/access";
import {
  admitSubscriptionMatches,
  candidates,
  conversationCandidates,
  eventAgentHops,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventWriter,
} from "../../subscriptions/events/match";
import { admit } from "../admission";
import { and, eq, isNull, sql } from "drizzle-orm";

type Message = typeof messagingMessages.$inferSelect;

/**
 * A message in a record's discussion reaches the agents subscribed to that record's comments,
 * under the rules of record events. Agents already receiving this message through message
 * admission do not also receive it through a subscription.
 */
async function admitComment(
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  const [record] = await db
    .select({
      entityId: entities.entityId,
      entityType: sql<EntityType>`${entities.entityType}`,
      accessEntityId: entities.accessEntityId,
      responsibleActorEntityId: entities.responsibleActorEntityId,
    })
    .from(messagingConversations)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, messagingConversations.organizationId),
        eq(entities.entityId, messagingConversations.subjectEntityId),
      ),
    )
    .where(
      and(
        eq(messagingConversations.id, message.conversationId),
        eq(messagingConversations.organizationId, organizationId),
      ),
    );
  if (!record) return [];
  const matches = (await candidates(db, organizationId, [record]))
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) &&
        !addressedAgents.has(subscription.userAgentId) &&
        subscriptionCovers(subscription, record) &&
        groupMatches(subscription, "comments"),
    )
    .map((subscription) => ({
      subscription,
      events: [{ messageId: message.id, entityId: record.entityId }],
    }));
  if (!matches.length) return [];
  const hops = await eventAgentHops(db, writer, message.originTurnId);
  return admitSubscriptionMatches(db, organizationId, matches, undefined, hops);
}

/** Channel replies also count as comments on tasks bound to that exact root. */
async function admitSourceThreadComment(
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  if (!message.threadId) return [];
  const records = await db
    .select({
      entityId: entities.entityId,
      entityType: sql<EntityType>`${entities.entityType}`,
      accessEntityId: entities.accessEntityId,
      responsibleActorEntityId: entities.responsibleActorEntityId,
    })
    .from(messageEntityReferences)
    .innerJoin(entities, eq(entities.entityId, messageEntityReferences.entityId))
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(
      and(
        eq(messageEntityReferences.organizationId, organizationId),
        eq(messageEntityReferences.conversationId, message.conversationId),
        eq(messageEntityReferences.messageId, message.threadId),
        eq(messageEntityReferences.purpose, "discussion"),
        isNull(messagingMessages.deletedAt),
        isNull(messagingMessages.threadId),
      ),
    );
  if (!records.length) return [];
  const subscriptions = (await candidates(db, organizationId, records)).filter(
    (subscription) =>
      writerHeard(subscription, writer) &&
      !addressedAgents.has(subscription.userAgentId) &&
      groupMatches(subscription, "comments"),
  );
  if (!subscriptions.length) return [];
  const visible = await visibleConversationPairs(
    db,
    organizationId,
    subscriptions.map((subscription) => ({
      actorEntityId: subscription.agentActorEntityId,
      ownerUserId: subscription.ownerUserId,
      conversationId: message.conversationId,
    })),
  );
  const matches = subscriptions.flatMap((subscription) => {
    if (
      !visible.has(
        conversationPairKey({
          actorEntityId: subscription.agentActorEntityId,
          conversationId: message.conversationId,
        }),
      )
    )
      return [];
    const events = records
      .filter((record) => subscriptionCovers(subscription, record))
      .map((record) => ({ messageId: message.id, entityId: record.entityId }));
    return events.length ? [{ subscription, events }] : [];
  });
  if (!matches.length) return [];
  return admitSubscriptionMatches(
    db,
    organizationId,
    matches,
    undefined,
    await eventAgentHops(db, writer, message.originTurnId),
  );
}

/**
 * A message in a channel or group reaches the agents subscribed to that conversation, top-level
 * or in a thread. The loop rules of record events apply. Agents already receiving this message
 * through message admission do not also receive it through a subscription.
 */
async function admitConversationMessage(
  db: DatabaseExecutor,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  const matches = (await conversationCandidates(db, message.conversationId))
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) &&
        (subscription.scopeThreadId === null ||
          subscription.scopeThreadId === (message.threadId ?? message.id)),
    )
    .map((subscription) => ({
      subscription,
      events: [
        {
          messageId: message.id,
          conversationId: message.conversationId,
          threadId: message.threadId,
        },
      ],
    }));
  if (!matches.length) return [];
  const hops = await eventAgentHops(db, writer, message.originTurnId);
  const groups = new Map<string, typeof matches>();
  for (const match of matches) {
    const organizationId = match.subscription.organizationId;
    const group = groups.get(organizationId) ?? [];
    group.push(match);
    groups.set(organizationId, group);
  }
  const hints: RealtimeHint[] = [];
  for (const [organizationId, group] of groups)
    hints.push(
      ...(await admitSubscriptionMatches(db, organizationId, group, undefined, hops, {
        addressedAgents,
        renewAutomatic: writer.kind === "human",
      })),
    );
  return hints;
}

/**
 * `subscribed` is whether an active subscription hears the conversation, read with the
 * conversation by `conversationSubscribed`. False: no subscription is looked for.
 */
export async function routeMessage(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: Message,
  conversationKind: ConversationKind,
  subscribed: boolean,
  threadDiscussionOrganizationId?: string,
): Promise<RealtimeHint[]> {
  const author = scope.actorEntityId
    ? ({ kind: "agent", actorEntityId: scope.actorEntityId } as const)
    : ({ kind: "human", userId: scope.userId } as const);
  const { items, hints } = await admit(db, [
    {
      type: "message",
      organizationId: scope.organizationId,
      author,
      message,
      conversationKind,
    },
  ]);
  const writer: EventWriter = { actorEntityId: message.authorActorEntityId, kind: author.kind };
  const addressed = new Set(items.map((item) => item.userAgentId));
  if (conversationKind === "discussion")
    hints.push(...(await admitComment(db, scope.organizationId, message, writer, addressed)));
  if (conversationKind === "channel" && threadDiscussionOrganizationId)
    hints.push(
      ...(await admitSourceThreadComment(
        db,
        threadDiscussionOrganizationId,
        message,
        writer,
        addressed,
      )),
    );
  if (subscribed && (conversationKind === "channel" || conversationKind === "group"))
    hints.push(...(await admitConversationMessage(db, message, writer, addressed)));
  return hints;
}
