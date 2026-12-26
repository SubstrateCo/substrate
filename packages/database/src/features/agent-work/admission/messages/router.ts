import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../../core/actors/access";
import { actors } from "../../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { deliverMessageToExternal } from "../../../external-assistants/inbox/delivery";
import { threadAgentParticipant } from "../../../messaging/access";
import { messagingMessages, messagingParticipants } from "../../../messaging/schema";
import { respondToRequestInTransaction } from "../../requests/decisions";
import { answerableBy, ownedRequests } from "../../requests/request-views";
import { agentRequests } from "../../requests/requests.schema";
import type { EventWriter } from "../../subscriptions/events/match";
import {
  matchConversationMessagesEffect,
  matchDiscussionCommentEffect,
  matchSourceThreadCommentEffect,
  type ConversationRoute,
  type RoutedMessageRow,
} from "../../subscriptions/events/message-match";
import { runWorkflow, step, type WorkFailure } from "../../workflow";
import { admitEffect, workspaceLocks } from "../admission";
import {
  parseAddressedBody,
  threadAddressEffect,
  type ParsedAddressBody,
  type RoutedMessage,
} from "./addressing";
import { isWithdrawalMessage } from "./focus";
import { clearPriorPendingFragments, fragmentPattern, withdrawPendingFragments } from "./fragments";
import { and, eq, isNull } from "drizzle-orm";
import { DateTime, Effect } from "effect";

const hasLiveAgentInConversation = Effect.fn("hasLiveAgentInConversation")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  message: RoutedMessageRow,
) {
  const [member] = yield* step(() =>
    db
      .select({ id: userAgents.id })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .innerJoin(userAgents, and(eq(userAgents.id, actors.userAgentId), harnessAgent))
      .where(
        and(
          threadAgentParticipant(message),
          activeActorCondition(actors),
          eq(actors.organizationId, organizationId),
        ),
      )
      .limit(1),
  );
  return Boolean(member);
});

const replyTarget = Effect.fn("replyTarget")(function* (
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: RoutedMessageRow,
  parsed: ParsedAddressBody,
) {
  const id = message.replyToMessageId;
  if (!id || scope.actorEntityId || (parsed.mentionsPerson && !parsed.mentions.size)) return;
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
  if (parsed.mentions.size && (parsed.mentions.size !== 1 || !parsed.mentions.has(target.actorId)))
    return;
  const request = other ? undefined : target.request;
  const payload = request?.payload;
  const question =
    payload?.type === "questions" && payload.questions.length === 1
      ? payload.questions[0]
      : undefined;
  const text = parsed.fullText.replace(/^@\[agent:[^\]]+\][,:]?\s*/i, "").trim();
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
 * Shared tail for synchronous routing (`routeMessage`) and asynchronous classifier completion
 * (`decision.ts`): admits direct triggers, then fans out comment and conversation subscriptions.
 */
export const dispatchMessageEffects = Effect.fn("dispatchMessageEffects")(function* (
  db: DatabaseExecutor,
  input: {
    organizationId: string;
    messages: RoutedMessageRow[];
    writer: EventWriter;
    senderOwner: string;
    directTriggers: RoutedMessage[];
    preAddressed?: readonly string[];
    discussionComments?: boolean;
    sourceThreadOrganizationId?: string;
    conversation?: ConversationRoute;
    at?: Date;
    locked?: ReturnType<typeof workspaceLocks>;
    deliverExternal?: (agentAddressed: boolean) => Promise<Set<string>>;
  },
): Effect.fn.Return<RealtimeHint[], WorkFailure> {
  const { hints, suppressFollows: addressed } = yield* admitEffect(
    db,
    input.directTriggers,
    input.at,
    input.locked,
  );
  for (const agentId of input.preAddressed ?? []) addressed.add(agentId);
  if (input.deliverExternal) {
    const assistants = yield* step(() => input.deliverExternal!(addressed.size > 0));
    for (const id of assistants) addressed.add(id);
  }

  const primary = input.messages[0]!;
  if (input.discussionComments)
    hints.push(
      ...(yield* matchDiscussionCommentEffect(
        db,
        input.organizationId,
        primary,
        input.writer,
        addressed,
      )),
    );
  if (input.sourceThreadOrganizationId) {
    const commentAddressed = new Set(addressed);
    if (input.conversation?.kind === "direct")
      for (const agent of input.conversation.invited ?? []) commentAddressed.add(agent.userAgentId);
    hints.push(
      ...(yield* matchSourceThreadCommentEffect(
        db,
        input.sourceThreadOrganizationId,
        input.messages,
        input.writer,
        commentAddressed,
      )),
    );
  }
  if (input.conversation)
    hints.push(
      ...(yield* matchConversationMessagesEffect(
        db,
        input.messages,
        input.writer,
        addressed,
        input.conversation,
        input.senderOwner,
      )),
    );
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

  const parsed = parseAddressedBody(message.body);
  const reply = yield* replyTarget(db, scope, message, parsed);
  const trigger: RoutedMessage = {
    type: "message",
    implicitActorId: reply?.actorId,
    organizationId: scope.organizationId,
    author,
    message,
    conversationKind,
  };
  const address = checkAddress ? yield* threadAddressEffect(db, trigger, true, parsed) : undefined;
  if (address?.kind === "blocked") return [];

  const writer: EventWriter = { actorEntityId: message.authorActorEntityId, kind: author.kind };
  const sourceThreadOrganizationId =
    conversationKind === "channel" ? threadDiscussionOrganizationId : undefined;
  const deliverExternal =
    author.kind === "human" && !reply?.answered
      ? (agentAddressed: boolean) =>
          deliverMessageToExternal(
            db,
            scope,
            { ...message, body: parsed.fullText },
            conversationKind,
            agentAddressed,
          )
      : undefined;

  if (address?.kind === "decide") {
    if (reply?.answered) return [];
    const addressed = new Set<string>();
    if (deliverExternal) {
      const assistants = yield* step(() => deliverExternal(false));
      for (const id of assistants) addressed.add(id);
    }
    const now = yield* DateTime.nowAsDate;
    const locked = workspaceLocks(db, now);
    if (yield* locked(scope.organizationId)) {
      if (message.threadId && fragmentPattern.test(message.body))
        yield* step(() => clearPriorPendingFragments(db, message.id));
      return [];
    }

    const hints: RealtimeHint[] = [];
    if (parsed.mentions.size && !address.origin?.approvedOnly) {
      const immediate: RoutedMessage = {
        ...trigger,
        ownerMentionOnly: true,
        resolvedPeer: address.origin,
      };
      const admitted = yield* admitEffect(db, [immediate], now, locked);
      hints.push(...admitted.hints);
      for (const agentId of admitted.suppressFollows) addressed.add(agentId);
    }

    if (
      address.agents.length === 0 &&
      !(yield* hasLiveAgentInConversation(db, scope.organizationId, message))
    ) {
      if (sourceThreadOrganizationId)
        hints.push(
          ...(yield* matchSourceThreadCommentEffect(
            db,
            sourceThreadOrganizationId,
            [message],
            writer,
            addressed,
          )),
        );
      return hints;
    }

    yield* step(() =>
      db
        .update(messagingMessages)
        .set({ attentionDueAt: now })
        .where(and(eq(messagingMessages.id, message.id), isNull(messagingMessages.attentionDueAt))),
    );
    effectsFor(db).threadDecisionDue();
    return hints;
  }

  const ambient =
    address?.kind === "ambient" ||
    (!!message.replyToMessageId &&
      !reply &&
      !parsed.mentions.size &&
      (conversationKind === "channel" || conversationKind === "group"));

  const resolvedTrigger: RoutedMessage =
    address?.kind === "direct"
      ? {
          ...trigger,
          implicitActorId: address.agent.actorId,
          resolvedAgent: {
            actorId: address.agent.actorId,
            organizationId: scope.organizationId,
            userAgentId: address.agent.userAgentId,
            ownerUserId: address.agent.ownerUserId,
          },
          inferred: address.inferred,
          continuation: address.continuation,
        }
      : trigger;

  const directActors = new Set(parsed.mentions);
  if (resolvedTrigger.implicitActorId) directActors.add(resolvedTrigger.implicitActorId);
  let conversation: ConversationRoute | undefined;
  if (subscribed && (conversationKind === "channel" || conversationKind === "group")) {
    conversation = directActors.size
      ? { kind: "direct", actors: directActors }
      : { kind: ambient ? "ambient" : "observe" };
  }

  // Turnless agent messages can join a live thread as context, but cannot start a watch loop.
  const contextOnly = writer.kind === "agent" && !message.originTurnId;
  return yield* dispatchMessageEffects(db, {
    organizationId: scope.organizationId,
    messages: [message],
    writer,
    senderOwner: scope.userId,
    directTriggers: ambient || reply?.answered ? [] : [resolvedTrigger],
    preAddressed: reply?.answered ? [reply.answered] : undefined,
    discussionComments: !contextOnly && conversationKind === "discussion",
    sourceThreadOrganizationId: contextOnly ? undefined : sourceThreadOrganizationId,
    conversation: contextOnly ? undefined : conversation,
    deliverExternal,
  });
});
