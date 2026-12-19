import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { deliverMessageToExternal } from "../../../external-assistants/inbox/delivery";
import { messagingMessages } from "../../../messaging/schema";
import { respondToRequestInTransaction } from "../../requests/decisions";
import { answerableBy, ownedRequests } from "../../requests/request-views";
import { agentRequests } from "../../requests/requests.schema";
import type { EventWriter } from "../../subscriptions/events/match";
import type { ConversationRoute, RoutedMessageRow } from "../../subscriptions/events/message-match";
import { runWorkflow, step } from "../../workflow";
import {
  addressedText,
  mentionedAgents,
  mentionsPerson,
  threadAddressEffect,
  type RoutedMessage,
  type ThreadAddressResult,
} from "./addressing";
import { isWithdrawalMessage } from "./focus";
import { withdrawPendingFragments } from "./fragments";
import { executeMessageRoutePlanEffect, type MessageRoutePlan } from "./route-plan";
import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";

const replyTarget = Effect.fn("replyTarget")(function* (
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: RoutedMessageRow,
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

/** Pure planner converting addressing & reply resolution into a single executable route plan. */
function buildMessageRoutePlan(input: {
  scope: SessionIdentity;
  message: RoutedMessageRow;
  conversationKind: ConversationKind;
  subscribed: boolean;
  threadDiscussionOrganizationId?: string;
  trigger: RoutedMessage;
  reply?: { actorId: string; answered?: string };
  address?: ThreadAddressResult;
}): MessageRoutePlan {
  const {
    scope,
    message,
    conversationKind,
    subscribed,
    threadDiscussionOrganizationId,
    trigger,
    reply,
    address,
  } = input;
  const writer: EventWriter = {
    actorEntityId: message.authorActorEntityId,
    kind: trigger.author.kind,
  };
  const preAddressed = reply?.answered ? [reply.answered] : [];

  if (address?.kind === "blocked") return { kind: "noop" };

  if (address?.kind === "decide") {
    if (reply?.answered) return { kind: "noop" };
    const mentions = mentionedAgents(message.body);
    const immediateTriggers: RoutedMessage[] =
      mentions.size && !address.origin?.approvedOnly
        ? [
            {
              ...trigger,
              ownerMentionOnly: true,
              resolvedPeer: address.origin,
            },
          ]
        : [];
    return {
      kind: "defer",
      organizationId: scope.organizationId,
      message,
      writer,
      immediateTriggers,
      verifyLiveAgent: address.agents.length === 0,
      sourceThreadOrganizationId: address.shared ? threadDiscussionOrganizationId : undefined,
      preAddressed: [...preAddressed, ...address.agents.map((agent) => agent.userAgentId)],
    };
  }

  const mentions = mentionedAgents(message.body);
  const ambient =
    address?.kind === "ambient" ||
    (!!message.replyToMessageId &&
      !reply &&
      !mentions.size &&
      (conversationKind === "channel" || conversationKind === "group"));

  const resolvedTrigger: RoutedMessage =
    address?.kind === "direct"
      ? {
          ...trigger,
          implicitActorId: address.agents[0]!.actorId,
          inferred: address.inferred,
          continuation: address.continuation,
        }
      : trigger;

  const directTriggers =
    ambient || reply?.answered || address?.kind === "human-only" ? [] : [resolvedTrigger];

  const directActors = new Set(mentions);
  if (resolvedTrigger.implicitActorId) directActors.add(resolvedTrigger.implicitActorId);
  let conversation: ConversationRoute | undefined;
  if (subscribed && (conversationKind === "channel" || conversationKind === "group")) {
    conversation = directActors.size
      ? { kind: "direct", actors: directActors }
      : { kind: ambient ? "ambient" : "observe" };
  }

  // Turnless agent messages can join a live thread as context, but cannot start a watch loop.
  const contextOnly = writer.kind === "agent" && !message.originTurnId;
  return {
    kind: "dispatch",
    organizationId: scope.organizationId,
    conversationKind,
    messages: [message],
    writer,
    senderOwner: scope.userId,
    directTriggers,
    preAddressed,
    subscriptions: contextOnly
      ? {}
      : {
          discussionComments: conversationKind === "discussion",
          sourceThreadOrganizationId:
            conversationKind === "channel" ? threadDiscussionOrganizationId : undefined,
          conversation,
        },
  };
}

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
  message: RoutedMessageRow,
  conversationKind: ConversationKind,
  subscribed: boolean,
  threadDiscussionOrganizationId?: string,
  checkAddress = true,
) {
  const author = scope.actorEntityId
    ? ({ kind: "agent", actorEntityId: scope.actorEntityId } as const)
    : ({ kind: "human", userId: scope.userId } as const);
  const ordinaryReply = author.kind === "human" && message.threadId && !message.replyToMessageId;
  if (ordinaryReply && isWithdrawalMessage(message.body)) {
    if (yield* step(() => withdrawPendingFragments(db, message))) return [];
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
  const plan = buildMessageRoutePlan({
    scope,
    message,
    conversationKind,
    subscribed,
    threadDiscussionOrganizationId,
    trigger,
    reply,
    address,
  });
  const deliverExternal =
    author.kind === "human" && !reply?.answered
      ? (agentAddressed: boolean) =>
          deliverMessageToExternal(
            db,
            scope,
            { ...message, body: addressedText(message.body) },
            conversationKind,
            agentAddressed,
          )
      : undefined;
  return yield* executeMessageRoutePlanEffect(db, plan, undefined, deliverExternal);
});
