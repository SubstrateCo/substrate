import { triggerRegistry, type InboxSourceRef } from "@substrate/contracts/agent-work";
import type { Usage } from "@substrate/contracts/harness-runtime";

import { userAgents } from "../../core/actors/user-agents.schema";
import type { TurnAnalyticsProperties } from "../../core/analytics";
import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { TurnRow } from "./host/held-turn";
import type { ItemRow } from "./queue/items";
import { and, eq } from "drizzle-orm";

function sourceMessageIds(ref: InboxSourceRef): string[] {
  switch (ref.source) {
    case "owner_message":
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
      trigger_type: item.source,
      can_start_turn: triggerRegistry[item.source].canStartTurn,
      source_message_ids: messages,
      initiated_by_user_id: item.source === "owner_message" ? item.ownerUserId : null,
    },
  });
}

export async function turnAnalytics(db: DatabaseExecutor, turn: TurnRow) {
  const [agent] = await db
    .select({ harness: userAgents.harness, model: userAgents.model })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.id, turn.userAgentId),
        eq(userAgents.organizationId, turn.organizationId),
        eq(userAgents.userId, turn.ownerUserId),
      ),
    );
  if (!agent) throw new Error("Turn agent configuration is missing.");
  const properties: TurnAnalyticsProperties = {
    agent_id: turn.userAgentId,
    session_id: turn.sessionId,
    turn_id: turn.id,
    attempt: turn.attempt,
    turn_kind: turn.kind,
    is_handoff: turn.handoff,
    harness: agent.harness,
    model: agent.model,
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
  const common = await turnAnalytics(db, turn);
  effectsFor(db).track({
    ...common,
    event: "agent_turn_finished",
    timestamp: now,
    properties: {
      ...common.properties,
      status: result.status,
      outcome: result.outcome ?? null,
      duration_ms:
        turn.attempt === 1 ? Math.max(0, now.getTime() - turn.startedAt.getTime()) : null,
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
      total_tokens: usage?.totalTokens ?? null,
      input_tokens: usage?.inputTokens ?? null,
      output_tokens: usage?.outputTokens ?? null,
      cached_input_tokens: usage?.cachedInputTokens ?? null,
      cached_write_tokens: usage?.cachedWriteTokens ?? null,
      reasoning_tokens: usage?.reasoningTokens ?? null,
      usage_source: "harness",
      usage_complete: usage?.inputTokens !== undefined && usage.outputTokens !== undefined,
    },
  });
}
