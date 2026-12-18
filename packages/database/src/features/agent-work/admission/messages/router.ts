import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { messagingMessages } from "../../../messaging/schema";
import { respondToRequestInTransaction } from "../../requests/decisions";
import { answerableBy, ownedRequests } from "../../requests/request-views";
import { agentRequests } from "../../requests/requests.schema";
import type { EventWriter } from "../../subscriptions/events/match";
import {
  matchConversationMessagesEffect,
  matchDiscussionCommentEffect,
  matchSourceThreadCommentEffect,
} from "../../subscriptions/events/message-match";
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
import { and, eq, isNull } from "drizzle-orm";
import { Clock, Effect } from "effect";

type Message = typeof messagingMessages.$inferSelect;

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
  if (pendingAddress) {
    if (threadDiscussionOrganizationId && address?.kind === "decide" && address.shared)
      hints.push(
        ...(yield* matchSourceThreadCommentEffect(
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
    hints.push(
      ...(yield* matchDiscussionCommentEffect(
        db,
        scope.organizationId,
        message,
        writer,
        addressed,
      )),
    );
  if (conversationKind === "channel" && threadDiscussionOrganizationId)
    hints.push(
      ...(yield* matchSourceThreadCommentEffect(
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
      ...(yield* matchConversationMessagesEffect(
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
