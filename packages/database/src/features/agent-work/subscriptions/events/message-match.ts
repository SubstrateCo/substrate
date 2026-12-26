import {
  policyForSubscription,
  subscriptionKindOf,
  subscriptionLimits,
} from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messageEntityReferences } from "../../../context/schema";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { hintPresence } from "../../presence/presence";
import type { AgentRef } from "../../queue/sessions";
import { step } from "../../workflow";
import { conversationPairKey, visibleConversationPairs } from "../access";
import { ensureThreadFollowEffect } from "../automatic";
import type { SubscriptionRow } from "../subscriptions";
import {
  admitSubscriptionMatchesEffect,
  candidates,
  conversationCandidates,
  eventAgentHopsEffect,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventWriter,
} from "./match";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

export type RoutedMessageRow = typeof messagingMessages.$inferSelect;

export type ConversationRoute =
  | { kind: "observe" | "ambient" }
  | {
      kind: "direct";
      actors: ReadonlySet<string>;
      continuation?: boolean;
      invited?: AgentRef[];
    };

function hearsMessage(
  subscription: SubscriptionRow,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  return (
    writerHeard(subscription, writer) &&
    !(writer.kind === "agent" && addressedAgents.has(subscription.userAgentId))
  );
}

function matchesCommentSubscription(
  subscription: SubscriptionRow,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  return (
    hearsMessage(subscription, writer, addressedAgents) &&
    (!policyForSubscription(subscription).suppressWhenAddressed ||
      !addressedAgents.has(subscription.userAgentId)) &&
    groupMatches(subscription.filter, "comments")
  );
}

/**
 * A message in a record's discussion reaches the agents subscribed to that record's comments,
 * under the rules of record events. Agents already receiving this message through direct
 * admission do not also receive it through a non-standing subscription.
 */
export const matchDiscussionCommentEffect = Effect.fn("matchDiscussionCommentEffect")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  message: RoutedMessageRow,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  const [record] = yield* step(() =>
    db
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
      ),
  );
  if (!record) return [];
  const matches = (yield* step(() => candidates(db, organizationId, [record])))
    .filter(
      (subscription) =>
        matchesCommentSubscription(subscription, writer, addressedAgents) &&
        subscriptionCovers(subscription, record),
    )
    .map((subscription) => ({
      subscription,
      events: [{ messageId: message.id, entityId: record.entityId, entityType: record.entityType }],
    }));
  if (!matches.length) return [];
  const hops = yield* eventAgentHopsEffect(db, writer, message.originTurnId);
  return yield* admitSubscriptionMatchesEffect(db, organizationId, matches, undefined, hops);
});

/** Channel replies also count as comments on tasks bound to that exact root. */
export const matchSourceThreadCommentEffect = Effect.fn("matchSourceThreadCommentEffect")(
  function* (
    db: DatabaseExecutor,
    organizationId: string,
    messages: RoutedMessageRow[],
    writer: EventWriter,
    addressedAgents: ReadonlySet<string>,
  ) {
    const primary = messages[0];
    const threadId = primary?.threadId;
    if (!primary || !threadId) return [];
    const records = yield* step(() =>
      db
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
            eq(messageEntityReferences.conversationId, primary.conversationId),
            eq(messageEntityReferences.messageId, threadId),
            eq(messageEntityReferences.purpose, "discussion"),
            isNull(messagingMessages.deletedAt),
            isNull(messagingMessages.threadId),
          ),
        ),
    );
    if (!records.length) return [];
    const subscriptions = (yield* step(() => candidates(db, organizationId, records))).filter(
      (subscription) => matchesCommentSubscription(subscription, writer, addressedAgents),
    );
    if (!subscriptions.length) return [];
    const visible = yield* step(() =>
      visibleConversationPairs(
        db,
        organizationId,
        subscriptions.map((subscription) => ({
          actorEntityId: subscription.agentActorEntityId,
          ownerUserId: subscription.ownerUserId,
          conversationId: primary.conversationId,
        })),
      ),
    );
    const matches = subscriptions.flatMap((subscription) => {
      if (
        !visible.has(
          conversationPairKey({
            actorEntityId: subscription.agentActorEntityId,
            conversationId: primary.conversationId,
          }),
        )
      )
        return [];
      const covered = records.filter((record) => subscriptionCovers(subscription, record));
      const events = messages.flatMap((message) =>
        covered.map((record) => ({
          messageId: message.id,
          entityId: record.entityId,
          entityType: record.entityType,
        })),
      );
      return events.length ? [{ subscription, events }] : [];
    });
    if (!matches.length) return [];
    const hops = yield* eventAgentHopsEffect(db, writer, primary.originTurnId);
    return yield* admitSubscriptionMatchesEffect(db, organizationId, matches, undefined, hops);
  },
);

const inviteColleagueFollows = Effect.fn("inviteColleagueFollows")(function* (
  db: DatabaseExecutor,
  message: RoutedMessageRow,
  writer: EventWriter,
  invited: AgentRef[],
) {
  const origin = yield* eventAgentHopsEffect(db, writer, message.originTurnId);
  if (origin.agentHops > subscriptionLimits.agentHops) return null;
  for (const agent of invited)
    yield* ensureThreadFollowEffect(
      db,
      agent,
      message.conversationId,
      message.threadId ?? message.id,
    );
  return origin;
});

function selectConversationSubscriptions<S extends SubscriptionRow>(
  subscriptions: S[],
  message: RoutedMessageRow,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
  route: ConversationRoute,
  senderOwner: string,
) {
  const invited = route.kind === "direct" ? route.invited : undefined;
  const peerFollows = new Set<string>();
  const selected = subscriptions.filter((subscription) => {
    const isThreadFollow = subscriptionKindOf(subscription) === "thread_follow";
    if (route.kind === "ambient" && isThreadFollow) return false;
    if (route.kind === "direct" && !route.actors.has(subscription.agentActorEntityId)) return false;

    if (isThreadFollow && subscription.ownerUserId !== senderOwner) {
      // Shared-workspace subscriptions remain independent. The classifier only sees local members.
      if (subscription.organizationId !== message.authorOrganizationId)
        return route.kind === "observe" && hearsMessage(subscription, writer, addressedAgents);
      if (!invited) return false;
      if (writer.kind === "agent") peerFollows.add(subscription.id);
      return true;
    }
    return hearsMessage(subscription, writer, addressedAgents);
  });
  return { selected, peerFollows };
}

/**
 * A message in a channel or group reaches the agents subscribed to that conversation, top-level
 * or in a thread. The loop rules of record events apply. Agents already receiving this message
 * through direct admission do not also receive it through a non-standing subscription.
 */
export const matchConversationMessagesEffect = Effect.fn("matchConversationMessagesEffect")(
  function* (
    db: DatabaseExecutor,
    messages: RoutedMessageRow[],
    writer: EventWriter,
    addressedAgents: ReadonlySet<string>,
    route: ConversationRoute,
    senderOwner: string,
  ) {
    const message = messages[0]!;
    const invited = route.kind === "direct" ? route.invited : undefined;
    const origin = invited
      ? yield* inviteColleagueFollows(db, message, writer, invited)
      : undefined;
    if (invited && !origin) return [];

    const allCandidates = yield* step(() =>
      conversationCandidates(
        db,
        message.conversationId,
        message.threadId ?? message.id,
        Boolean(message.threadId),
      ),
    );
    const { selected, peerFollows } = selectConversationSubscriptions(
      allCandidates,
      message,
      writer,
      addressedAgents,
      route,
      senderOwner,
    );
    if (!selected.length) return [];

    const events = messages.map(({ id, conversationId, threadId }) => ({
      messageId: id,
      conversationId,
      threadId,
    }));
    const matches = selected.map((subscription) => ({ subscription, events }));
    const hops = origin ?? (yield* eventAgentHopsEffect(db, writer, message.originTurnId));
    const groups = Map.groupBy(matches, ({ subscription }) => subscription.organizationId);
    const hints: RealtimeHint[] = [];
    for (const [organizationId, group] of groups)
      hints.push(
        ...(yield* admitSubscriptionMatchesEffect(db, organizationId, group, undefined, hops, {
          addressedAgents,
          peerFollows,
          directActors: route.kind === "direct" ? route.actors : undefined,
          newRequest: writer.kind === "human" && route.kind === "direct" && !route.continuation,
          renewAutomatic: writer.kind === "human" && !invited,
        })),
      );
    if (hints.length && route.kind === "direct" && route.continuation)
      hintPresence(db, [
        { originConversationId: message.conversationId, destinationConversationId: null },
      ]);
    return hints;
  },
);
