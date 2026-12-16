import { subscriptionLimits } from "@substrate/contracts/agent-work";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { actors } from "../../../../core/actors/schema";
import { effectsFor } from "../../../../core/effects";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { messageEntityReferences } from "../../../context/schema";
import { deliverMessageToExternal } from "../../../external-assistants/inbox/delivery";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { hintPresence } from "../../presence/presence";
import type { AgentRef } from "../../queue/sessions";
import { respondToRequestInTransaction } from "../../requests/decisions";
import { answerableBy, ownedRequests } from "../../requests/request-views";
import { agentRequests } from "../../requests/requests.schema";
import { conversationPairKey, visibleConversationPairs } from "../../subscriptions/access";
import { ensureThreadFollowEffect } from "../../subscriptions/automatic";
import {
  admitSubscriptionMatchesEffect,
  candidates,
  conversationCandidates,
  eventAgentHopsEffect,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventWriter,
} from "../../subscriptions/events/match";
import type { SubscriptionRow } from "../../subscriptions/subscriptions";
import { runWorkflow, step } from "../../workflow";
import { admitEffect } from "../admission";
import {
  addressedText,
  mentionedAgents,
  mentionsPerson,
  threadAddressEffect,
  type RoutedMessage,
} from "./addressing";
import { withdrawPending } from "./focus";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Clock, Effect } from "effect";

type Message = typeof messagingMessages.$inferSelect;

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

const replyTarget = Effect.fn("replyTarget")(function* (
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: Message,
) {
  const id = message.replyToMessageId;
  if (
    !id ||
    scope.actorEntityId ||
    (mentionsPerson(message.body) && !mentionedAgents(message.body).size)
  )
    return;
  const [target, other] = yield* step(() =>
    db
      .select({ actorId: messagingMessages.authorActorEntityId, request: agentRequests })
      .from(messagingMessages)
      .innerJoin(
        actors,
        and(eq(actors.entityId, messagingMessages.authorActorEntityId), eq(actors.type, "agent")),
      )
      .leftJoin(
        agentRequests,
        and(
          eq(agentRequests.anchorMessageId, messagingMessages.id),
          eq(agentRequests.conversationId, message.conversationId),
          eq(agentRequests.agentActorEntityId, messagingMessages.authorActorEntityId),
          ownedRequests(scope),
          eq(agentRequests.mode, "async"),
          eq(agentRequests.kind, "question"),
          answerableBy("answer"),
        ),
      )
      .where(
        and(
          eq(messagingMessages.id, id),
          eq(messagingMessages.conversationId, message.conversationId),
          isNull(messagingMessages.deletedAt),
        ),
      )
      .limit(2),
  );
  if (!target) return;
  const mentioned = mentionedAgents(message.body);
  if (mentioned.size && (mentioned.size !== 1 || !mentioned.has(target.actorId))) return;
  const request = other ? undefined : target.request;
  const payload = request?.payload;
  const question =
    payload?.type === "questions" && payload.questions.length === 1
      ? payload.questions[0]
      : undefined;
  const text = addressedText(message.body)
    .replace(/^@\[agent:[^\]]+\][,:]?\s*/i, "")
    .trim();
  if (!text || !request || !question) return { actorId: target.actorId };
  if (question.allowCustom || question.options.some((option) => option.label === text)) {
    yield* step(() =>
      respondToRequestInTransaction(db, scope, request.id, {
        type: "questions",
        answers: { [question.id]: [text] },
      }),
    );
    return { answered: request.userAgentId, actorId: target.actorId };
  }
  return { actorId: target.actorId };
});

/**
 * A message in a record's discussion reaches the agents subscribed to that record's comments,
 * under the rules of record events. Agents already receiving this message through message
 * admission do not also receive it through a subscription.
 */
const admitComment = Effect.fn("admitComment")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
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
        hearsMessage(subscription, writer, addressedAgents) &&
        (subscription.standing || !addressedAgents.has(subscription.userAgentId)) &&
        subscriptionCovers(subscription, record) &&
        groupMatches(subscription, "comments"),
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
const admitSourceThreadComment = Effect.fn("admitSourceThreadComment")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
) {
  const threadId = message.threadId;
  if (!threadId) return [];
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
          eq(messageEntityReferences.conversationId, message.conversationId),
          eq(messageEntityReferences.messageId, threadId),
          eq(messageEntityReferences.purpose, "discussion"),
          isNull(messagingMessages.deletedAt),
          isNull(messagingMessages.threadId),
        ),
      ),
  );
  if (!records.length) return [];
  const subscriptions = (yield* step(() => candidates(db, organizationId, records))).filter(
    (subscription) =>
      hearsMessage(subscription, writer, addressedAgents) &&
      (subscription.standing || !addressedAgents.has(subscription.userAgentId)) &&
      groupMatches(subscription, "comments"),
  );
  if (!subscriptions.length) return [];
  const visible = yield* step(() =>
    visibleConversationPairs(
      db,
      organizationId,
      subscriptions.map((subscription) => ({
        actorEntityId: subscription.agentActorEntityId,
        ownerUserId: subscription.ownerUserId,
        conversationId: message.conversationId,
      })),
    ),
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
      .map((record) => ({
        messageId: message.id,
        entityId: record.entityId,
        entityType: record.entityType,
      }));
    return events.length ? [{ subscription, events }] : [];
  });
  if (!matches.length) return [];
  const hops = yield* eventAgentHopsEffect(db, writer, message.originTurnId);
  return yield* admitSubscriptionMatchesEffect(db, organizationId, matches, undefined, hops);
});

/**
 * A message in a channel or group reaches the agents subscribed to that conversation, top-level
 * or in a thread. The loop rules of record events apply. Agents already receiving this message
 * through message admission do not also receive it through a subscription.
 */
type ConversationRoute =
  | { kind: "observe" | "ambient" }
  | {
      kind: "direct";
      actors: ReadonlySet<string>;
      continuation?: boolean;
      invited?: AgentRef[];
    };

export const admitConversationMessages = Effect.fn("admitConversationMessages")(function* (
  db: DatabaseExecutor,
  messages: Message[],
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
  route: ConversationRoute,
  senderOwner: string,
) {
  const message = messages[0]!;
  const invited = route.kind === "direct" ? route.invited : undefined;
  const origin = invited
    ? yield* eventAgentHopsEffect(db, writer, message.originTurnId)
    : undefined;
  if (invited && origin) {
    if (origin.agentHops > subscriptionLimits.agentHops) return [];
    for (const agent of invited)
      yield* ensureThreadFollowEffect(
        db,
        agent,
        message.conversationId,
        message.threadId ?? message.id,
      );
  }
  const peerFollows = new Set<string>();
  const matches = (yield* step(() => conversationCandidates(db, message.conversationId)))
    .filter((subscription) => {
      switch (route.kind) {
        case "ambient":
          return subscription.automaticSlot === null;
        case "direct":
          return route.actors.has(subscription.agentActorEntityId);
        case "observe":
          return true;
      }
    })
    .filter((subscription) => {
      if (
        subscription.scopeThreadId &&
        subscription.scopeThreadId !== (message.threadId ?? message.id)
      )
        return false;
      if (subscription.automaticSlot !== null && subscription.ownerUserId !== senderOwner) {
        // Shared-workspace subscriptions remain independent. Jev only sees local members.
        if (subscription.organizationId !== message.authorOrganizationId)
          return route.kind === "observe" && hearsMessage(subscription, writer, addressedAgents);
        if (!invited) return false;
        if (writer.kind === "agent") peerFollows.add(subscription.id);
        return true;
      }
      return hearsMessage(subscription, writer, addressedAgents);
    })
    .map((subscription) => ({
      subscription,
      events: messages.map(({ id, conversationId, threadId }) => ({
        messageId: id,
        conversationId,
        threadId,
      })),
    }));
  if (!matches.length) return [];
  const hops = origin ?? (yield* eventAgentHopsEffect(db, writer, message.originTurnId));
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
});

/**
 * `subscribed` is whether an active subscription hears the conversation, read with the
 * conversation by `conversationSubscribed`. False: no subscription is looked for.
 */
export function routeMessage(
  ...args: Parameters<typeof routeMessageEffect>
): Promise<RealtimeHint[]> {
  return runWorkflow(routeMessageEffect(...args));
}

const routeMessageEffect = Effect.fn("routeMessageEffect")(function* (
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: Message,
  conversationKind: ConversationKind,
  subscribed: boolean,
  threadDiscussionOrganizationId?: string,
  checkAddress = true,
) {
  const author = scope.actorEntityId
    ? ({ kind: "agent", actorEntityId: scope.actorEntityId } as const)
    : ({ kind: "human", userId: scope.userId } as const);
  const ordinaryReply = author.kind === "human" && message.threadId && !message.replyToMessageId;
  if (
    ordinaryReply &&
    /^(?:actually,? )?(?:don['’]t|never ?mind|cancel that|ignore that)[.! ]*$/i.test(
      message.body.trim(),
    )
  ) {
    if (yield* step(() => withdrawPending(db, message))) return [];
  }
  const reply = yield* replyTarget(db, scope, message);
  const trigger: RoutedMessage = {
    type: "message",
    implicitActorId: reply?.actorId,
    organizationId: scope.organizationId,
    author,
    message,
    conversationKind,
  };
  const address = checkAddress ? yield* threadAddressEffect(db, trigger, true) : undefined;
  const ambient =
    address?.kind === "ambient" ||
    (address?.kind !== "decide" &&
      !!message.replyToMessageId &&
      !reply &&
      !mentionedAgents(message.body).size &&
      (conversationKind === "channel" || conversationKind === "group"));
  if (address?.kind === "direct") {
    trigger.implicitActorId = address.agents[0]!.actorId;
    trigger.inferred = address.inferred;
    trigger.continuation = address.continuation;
  } else if (address?.kind !== "human-only" && address?.kind !== "ambient") {
    trigger.addressing = address?.kind;
    if (address?.kind === "decide") trigger.resolvedPeer = address.origin;
  }
  const {
    hints,
    suppressFollows: addressed,
    pendingAddress,
  } = yield* admitEffect(
    db,
    ambient || reply?.answered || address?.kind === "human-only" ? [] : [trigger],
  );
  if (reply?.answered) addressed.add(reply.answered);
  else if (author.kind === "human") {
    const assistants = yield* step(() =>
      deliverMessageToExternal(
        db,
        scope,
        { ...message, body: addressedText(message.body) },
        conversationKind,
        addressed.size > 0,
      ),
    );
    for (const id of assistants) addressed.add(id);
  }
  if (pendingAddress) {
    if (threadDiscussionOrganizationId && address?.kind === "decide" && address.shared)
      hints.push(
        ...(yield* admitSourceThreadComment(
          db,
          threadDiscussionOrganizationId,
          message,
          { actorEntityId: message.authorActorEntityId, kind: author.kind },
          addressed,
        )),
      );
    const due = yield* Clock.currentTimeMillis;
    yield* step(() =>
      db
        .update(messagingMessages)
        .set({ attentionDueAt: new Date(due) })
        .where(and(eq(messagingMessages.id, message.id), isNull(messagingMessages.attentionDueAt))),
    );
    effectsFor(db).threadDecisionDue();
    return hints;
  }
  if (trigger.addressing) return hints;
  const writer: EventWriter = { actorEntityId: message.authorActorEntityId, kind: author.kind };
  if (conversationKind === "discussion")
    hints.push(...(yield* admitComment(db, scope.organizationId, message, writer, addressed)));
  if (conversationKind === "channel" && threadDiscussionOrganizationId)
    hints.push(
      ...(yield* admitSourceThreadComment(
        db,
        threadDiscussionOrganizationId,
        message,
        writer,
        addressed,
      )),
    );
  if (subscribed && (conversationKind === "channel" || conversationKind === "group")) {
    const directActors = mentionedAgents(message.body);
    if (trigger.implicitActorId) directActors.add(trigger.implicitActorId);
    hints.push(
      ...(yield* admitConversationMessages(
        db,
        [message],
        writer,
        addressed,
        directActors.size
          ? { kind: "direct", actors: directActors }
          : { kind: ambient ? "ambient" : "observe" },
        scope.userId,
      )),
    );
  }
  return hints;
});
