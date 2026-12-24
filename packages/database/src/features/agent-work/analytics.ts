import { triggerRegistry, type InboxSourceRef } from "@substrate/contracts/agent-work";
import type { Usage } from "@substrate/contracts/harness-runtime";

import { userAgents } from "../../core/actors/user-agents.schema";
import type { TurnAnalyticsProperties } from "../../core/analytics";
import { effectsFor } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { messagingMessages } from "../messaging/schema";
import type { TurnRow } from "./host/held-turn";
import type { ItemRow } from "./queue/items";
import { agentRequests } from "./requests/requests.schema";
import { agentTurns } from "./turns/turns.schema";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

function sourceMessageIds(ref: InboxSourceRef): string[] {
  switch (ref.source) {
    case "owner_message":
    case "agent_message":
      return [ref.messageId];
    case "thread_context":
    case "subscription_event":
      return [...new Set(ref.messageIds)];
    case "answer":
    case "approval_result":
      return ref.anchorMessageId ? [ref.anchorMessageId] : [];
    case "epoch":
    case "record_event":
    case "recovery":
    case "reflect":
    case "routine":
    case "self_wake":
    case "subscription_review":
      return [];
  }
}

export function trackWorkAdmitted(db: DatabaseExecutor, item: ItemRow, now: Date) {
  const messages = sourceMessageIds(item.sourceRef);
  const activities =
    item.sourceRef.source === "subscription_event" ? item.sourceRef.activityIds : [];
  effectsFor(db).track({
    event: "agent_work_admitted",
    id: [item.id, ...messages.toSorted(), ...activities.toSorted()].join(":"),
    timestamp: now,
    userId: item.ownerUserId,
    organizationId: item.organizationId,
    properties: {
      agent_id: item.userAgentId,
      session_id: item.sessionId,
      work_item_id: item.id,
      route:
        item.sourceRef.source === "owner_message"
          ? (item.sourceRef.reason ?? item.source)
          : item.source,
      scheduled_delay_ms: Math.max(0, item.availableAt.getTime() - now.getTime()),
      subscription_id:
        item.sourceRef.source === "subscription_event" ? item.sourceRef.subscriptionId : null,
      trigger_type: item.source,
      can_start_turn: triggerRegistry[item.source].canStartTurn,
      source_message_ids: messages,
      initiated_by_user_id: item.source === "owner_message" ? item.ownerUserId : null,
    },
  });
}

export function trackTurnStopRequested(
  db: DatabaseExecutor,
  turn: TurnRow & { previous: TurnRow["status"] },
  now: Date,
) {
  // Only the first stop of an active attempt can be paired with a finish.
  if (turn.previous !== "running" && turn.previous !== "waiting") return;
  effectsFor(db).track({
    event: "agent_turn_stop_requested",
    id: `${turn.id}:${turn.attempt}`,
    userId: turn.ownerUserId,
    organizationId: turn.organizationId,
    timestamp: now,
    properties: {
      agent_id: turn.userAgentId,
      turn_id: turn.id,
      attempt: turn.attempt,
      device_id: turn.leaseDeviceId,
      interruption: turn.interruption,
    },
  });
}

export async function turnAnalytics(db: DatabaseExecutor, turn: TurnRow, model?: string) {
  const [agent] = await db
    .select({
      harness: userAgents.harness,
      background: turn.leaseDeviceId
        ? db.$count(
            agentTurns,
            and(
              eq(agentTurns.ownerUserId, turn.ownerUserId),
              eq(agentTurns.leaseDeviceId, turn.leaseDeviceId),
              sql`case when ${agentTurns.attempt} > 1 then ${agentTurns.interruption}='app'
                  else ${agentTurns.kind}='unattended' end`,
              inArray(agentTurns.status, ["running", "waiting", "stopping"]),
              isNotNull(agentTurns.startedAt),
            ),
          )
        : sql<null>`null`,
    })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.id, turn.userAgentId),
        eq(userAgents.organizationId, turn.organizationId),
        eq(userAgents.userId, turn.ownerUserId),
      ),
    );
  if (!agent?.harness) throw new Error("Turn agent configuration is missing.");
  const properties: TurnAnalyticsProperties = {
    device_id: turn.leaseDeviceId,
    background_concurrency: agent.background,
    agent_id: turn.userAgentId,
    session_id: turn.sessionId,
    turn_id: turn.id,
    attempt: turn.attempt,
    turn_kind: turn.kind,
    is_handoff: turn.handoff,
    harness: agent.harness,
    model: model === "default" ? null : (model ?? null),
  };
  return {
    id: `${turn.id}:${turn.attempt}`,
    userId: turn.ownerUserId,
    organizationId: turn.organizationId,
    properties,
  };
}

export async function trackTurnFinished(
  db: DatabaseExecutor,
  turn: TurnRow,
  result: {
    status: TurnRow["status"];
    outcome?: TurnRow["outcome"];
    attentionReason?: TurnRow["attentionReason"];
    interruption?: TurnRow["interruption"];
  },
  now: Date,
  /** Final per-prompt counters, not context-window progress snapshots. */
  usage: Usage | null = null,
) {
  if (!turn.startedAt || turn.status === "assigned") return;
  let model = usage?.model ?? turn.usage?.model;
  if (usage?.modelUsage?.length)
    model = usage.modelUsage.length === 1 ? usage.modelUsage[0]!.model : undefined;
  const common = await turnAnalytics(db, turn, model);
  // A reported reply or a completed prompt alone is not evidence of a workspace effect.
  const goalTurnId = turn.goalTurnId ?? turn.id;
  const [snapshot] = await db
    .select({
      goalToolCalls: agentTurns.goalToolCalls,
      turn_messages: db.$count(
        messagingMessages,
        and(
          eq(messagingMessages.originTurnId, turn.id),
          eq(messagingMessages.authorActorEntityId, turn.agentActorEntityId),
          isNull(messagingMessages.deletedAt),
        ),
      ),
      turn_records: db.$count(
        entities,
        and(
          eq(entities.originTurnId, turn.id),
          eq(entities.organizationId, turn.organizationId),
          isNull(entities.deletedAt),
        ),
      ),
      turn_owner_requests: db.$count(
        agentRequests,
        and(
          eq(agentRequests.turnId, turn.id),
          eq(agentRequests.organizationId, turn.organizationId),
          eq(agentRequests.ownerUserId, turn.ownerUserId),
        ),
      ),
    })
    .from(agentTurns)
    .where(and(eq(agentTurns.id, goalTurnId), eq(agentTurns.organizationId, turn.organizationId)));
  if (!snapshot) throw new Error("Turn goal is missing.");
  const { goalToolCalls, ...outputs } = snapshot;
  effectsFor(db).track({
    ...common,
    event: "agent_turn_finished",
    timestamp: now,
    properties: {
      ...common.properties,
      ...outputs,
      needs_owner_attention: result.status === "needs_attention",
      status: result.status,
      outcome: result.outcome ?? null,
      duration_ms: Math.max(0, now.getTime() - turn.startedAt.getTime()),
      attention_reason: result.attentionReason ?? null,
      interruption: result.interruption ?? turn.interruption,
    },
  });
  effectsFor(db).track({
    ...common,
    event: "agent_usage_recorded",
    timestamp: now,
    properties: {
      ...common.properties,
      goal_turn_id: goalTurnId,
      goal_tool_calls: goalToolCalls,
      total_tokens: usage?.totalTokens ?? null,
      input_tokens: usage?.inputTokens ?? null,
      output_tokens: usage?.outputTokens ?? null,
      cached_input_tokens: usage?.cachedInputTokens ?? null,
      cached_write_tokens: usage?.cachedWriteTokens ?? null,
      reasoning_tokens: usage?.reasoningTokens ?? null,
      model_usage: usage?.modelUsage ?? null,
      usage_source: common.properties.harness,
      usage_complete: usage?.inputTokens !== undefined && usage.outputTokens !== undefined,
    },
  });
}
