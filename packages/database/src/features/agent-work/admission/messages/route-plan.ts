import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../../core/actors/access";
import { actors } from "../../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { threadAgentParticipant } from "../../../messaging/access";
import { messagingMessages, messagingParticipants } from "../../../messaging/schema";
import type { EventWriter } from "../../subscriptions/events/match";
import {
  matchConversationMessagesEffect,
  matchDiscussionCommentEffect,
  matchSourceThreadCommentEffect,
  type ConversationRoute,
  type RoutedMessageRow,
} from "../../subscriptions/events/message-match";
import { step, type WorkFailure } from "../../workflow";
import { admitEffect, workspaceLocks } from "../admission";
import type { RoutedMessage } from "./addressing";
import { clearPriorPendingFragments, fragmentPattern } from "./fragments";
import { and, eq, isNull } from "drizzle-orm";
import { Clock, Effect } from "effect";

export type MessageRoutePlan =
  | { kind: "noop" }
  | {
      kind: "defer";
      organizationId: string;
      message: RoutedMessageRow;
      writer: EventWriter;
      /** Same-owner explicitly mentioned agents that can wake immediately while colleagues are decided. */
      immediateTriggers: RoutedMessage[];
      /** When true, verify at least one live agent member exists before scheduling a decision. */
      verifyLiveAgent: boolean;
      sourceThreadOrganizationId?: string;
      preAddressed?: readonly string[];
    }
  | {
      kind: "dispatch";
      organizationId: string;
      conversationKind: ConversationKind;
      messages: RoutedMessageRow[];
      writer: EventWriter;
      senderOwner: string;
      directTriggers: RoutedMessage[];
      preAddressed?: readonly string[];
      subscriptions: {
        discussionComments?: boolean;
        sourceThreadOrganizationId?: string;
        conversation?: ConversationRoute;
      };
    };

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

/**
 * Single executor shared by synchronous message routing (`router.ts`) and asynchronous classifier
 * completion (`decision.ts`). Keeps admission, deferred decision scheduling, and subscription
 * fan-out consistent across both entry points.
 */
export const executeMessageRoutePlanEffect = Effect.fn("executeMessageRoutePlanEffect")(function* (
  db: DatabaseExecutor,
  plan: MessageRoutePlan,
  at?: Date,
  deliverExternal?: (agentAddressed: boolean) => Promise<Set<string>>,
): Effect.fn.Return<RealtimeHint[], WorkFailure> {
  if (plan.kind === "noop") return [];

  if (plan.kind === "defer") {
    const addressed = new Set<string>(plan.preAddressed);
    if (deliverExternal) {
      const assistants = yield* step(() => deliverExternal(addressed.size > 0));
      for (const id of assistants) addressed.add(id);
    }
    const now = at ?? new Date(yield* Clock.currentTimeMillis);
    if (yield* workspaceLocks(db, now)(plan.organizationId)) {
      if (plan.message.threadId && fragmentPattern.test(plan.message.body))
        yield* step(() => clearPriorPendingFragments(db, plan.message.id));
      return [];
    }

    const hints: RealtimeHint[] = [];
    if (plan.immediateTriggers.length) {
      const admitted = yield* admitEffect(db, plan.immediateTriggers, now);
      hints.push(...admitted.hints);
      for (const agentId of admitted.suppressFollows) addressed.add(agentId);
    }

    if (
      plan.verifyLiveAgent &&
      !(yield* hasLiveAgentInConversation(db, plan.organizationId, plan.message))
    ) {
      if (plan.sourceThreadOrganizationId)
        hints.push(
          ...(yield* matchSourceThreadCommentEffect(
            db,
            plan.sourceThreadOrganizationId,
            plan.message,
            plan.writer,
            addressed,
          )),
        );
      return hints;
    }

    yield* step(() =>
      db
        .update(messagingMessages)
        .set({ attentionDueAt: now })
        .where(
          and(eq(messagingMessages.id, plan.message.id), isNull(messagingMessages.attentionDueAt)),
        ),
    );
    effectsFor(db).threadDecisionDue();
    return hints;
  }

  const { hints, suppressFollows: addressed } = yield* admitEffect(db, plan.directTriggers, at);
  for (const agentId of plan.preAddressed ?? []) addressed.add(agentId);
  if (deliverExternal) {
    const assistants = yield* step(() => deliverExternal(addressed.size > 0));
    for (const id of assistants) addressed.add(id);
  }

  const primary = plan.messages[0]!;
  if (plan.subscriptions.discussionComments)
    hints.push(
      ...(yield* matchDiscussionCommentEffect(
        db,
        plan.organizationId,
        primary,
        plan.writer,
        addressed,
      )),
    );
  if (plan.subscriptions.sourceThreadOrganizationId) {
    const commentAddressed = new Set(addressed);
    if (plan.subscriptions.conversation?.kind === "direct")
      for (const agent of plan.subscriptions.conversation.invited ?? [])
        commentAddressed.add(agent.userAgentId);
    for (const message of plan.messages)
      hints.push(
        ...(yield* matchSourceThreadCommentEffect(
          db,
          plan.subscriptions.sourceThreadOrganizationId,
          message,
          plan.writer,
          commentAddressed,
        )),
      );
  }
  if (plan.subscriptions.conversation)
    hints.push(
      ...(yield* matchConversationMessagesEffect(
        db,
        plan.messages,
        plan.writer,
        addressed,
        plan.subscriptions.conversation,
        plan.senderOwner,
      )),
    );
  return hints;
});
