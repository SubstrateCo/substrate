import {
  agentActivityMaxLength,
  type AgentFolderKey,
  type TurnAttentionReason,
  type TurnInterruption,
  type TurnOutcome,
  type TurnStatus,
} from "@substrate/contracts/agent-work";
import type { QuotaFailure, TurnKind, Usage } from "@substrate/contracts/harness-runtime";

import { desktopDevices } from "../../../core/devices/schema";
import { idColumn } from "../../../core/ids";
import { messagingMessages } from "../../messaging/schema";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
import { agentSessions } from "../queue/sessions.schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const liveStates = sql.raw(`('assigned', 'running', 'waiting', 'stopping')`);

export const agentTurns = pgTable(
  "agent_turns",
  {
    id: idColumn(),
    ...agentWorkColumns(),
    sessionId: uuid("session_id").notNull(),
    /** Null on the first turn. Descendants spend that turn's remaining allowance. */
    goalTurnId: uuid("goal_turn_id"),
    /** Allocate lineage at claim, before any timers or branches; activate its limit on the first handoff. */
    collaborationRootTurnId: uuid("collaboration_root_turn_id"),
    collaborationState: text("collaboration_state").$type<"active" | "stopped">(),
    collaborationSteps: integer("collaboration_steps").notNull().default(0),
    collaborationLimit: integer("collaboration_limit").notNull().default(10),
    collaborationDeliveries: integer("collaboration_deliveries").notNull().default(0),
    collaborationRevision: integer("collaboration_revision").notNull().default(0),
    goalStarts: integer("goal_starts").notNull().default(0),
    goalToolCalls: integer("goal_tool_calls").notNull().default(0),
    goalProposals: integer("goal_proposals").notNull().default(0),
    goalTokens: integer("goal_tokens").notNull().default(0),
    goalElapsedMs: integer("goal_elapsed_ms").notNull().default(0),
    folderKey: text("folder_key").$type<AgentFolderKey>().notNull(),
    executionSlot: integer("execution_slot").notNull().default(0),
    exclusiveDevice: boolean("exclusive_device").notNull().default(false),
    kind: text("kind").$type<TurnKind>().notNull(),
    status: text("status").$type<TurnStatus>().notNull().default("assigned"),
    outcome: text("outcome").$type<TurnOutcome>(),
    attempt: integer("attempt").notNull().default(1),
    generation: integer("generation").notNull().default(1),
    handoff: boolean("handoff").notNull().default(false),
    resetGeneration: integer("reset_generation").notNull().default(0),
    error: text("error"),
    quotaFailure: jsonb("quota_failure").$type<QuotaFailure>(),
    attentionReason: text("attention_reason").$type<TurnAttentionReason>(),
    interruption: text("interruption").$type<TurnInterruption>(),
    recoveries: integer("recoveries").notNull().default(0),
    autoContinue: boolean("auto_continue").notNull().default(true),
    resumesTurnId: uuid("resumes_turn_id"),
    activity: text("activity"),
    usage: jsonb("usage").$type<Usage>(),
    leaseDeviceId: uuid("lease_device_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    ...agentWorkForeignKeys(table, "agent_turns"),
    unique("agent_turns_organization_unique").on(table.organizationId, table.id),
    foreignKey({
      name: "agent_turns_collaboration_fk",
      columns: [table.organizationId, table.collaborationRootTurnId],
      foreignColumns: [table.organizationId, table.id],
    }).onDelete("cascade"),
    index("agent_turns_collaboration_idx")
      .on(table.collaborationRootTurnId)
      .where(sql`${table.collaborationRootTurnId} is not null`),
    foreignKey({
      name: "agent_turns_goal_fk",
      columns: [table.organizationId, table.goalTurnId],
      foreignColumns: [table.organizationId, table.id],
    }).onDelete("cascade"),
    index("agent_turns_goal_idx")
      .on(table.organizationId, table.goalTurnId)
      .where(sql`${table.goalTurnId} is not null`),
    foreignKey({
      name: "agent_turns_session_fk",
      columns: [table.organizationId, table.userAgentId, table.sessionId],
      foreignColumns: [agentSessions.organizationId, agentSessions.userAgentId, agentSessions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_turns_lease_device_fk",
      columns: [table.ownerUserId, table.leaseDeviceId],
      foreignColumns: [desktopDevices.userId, desktopDevices.id],
    }),
    uniqueIndex("agent_turns_live_session_unique")
      .on(table.sessionId)
      .where(sql`${table.status} IN ${liveStates}`),
    uniqueIndex("agent_turns_live_agent_slot_unique")
      .on(table.userAgentId, table.executionSlot)
      .where(sql`${table.status} IN ${liveStates}`),
    uniqueIndex("agent_turns_live_exclusive_device_unique")
      .on(table.leaseDeviceId)
      .where(sql`${table.exclusiveDevice} AND ${table.status} IN ${liveStates}`),
    index("agent_turns_session_idx").on(table.sessionId, table.createdAt),
    index("agent_turns_agent_idx").on(table.userAgentId, table.createdAt, table.id),
    index("agent_turns_attention_idx")
      .on(table.userAgentId)
      .where(sql`${table.status} = 'needs_attention'`),
    // Attention and Needs you read an owner's few waiting turns across workspaces without scanning history.
    index("agent_turns_owner_attention_idx")
      .on(table.ownerUserId, table.organizationId, table.createdAt, table.id)
      .where(sql`${table.status} = 'needs_attention'`),
    index("agent_turns_owner_collaboration_active_idx")
      .on(table.ownerUserId, table.organizationId, table.createdAt, table.id)
      .where(sql`${table.collaborationState} = 'active'`),
    // Lease sweeps and host heartbeats/reconciles only touch the few live turns.
    index("agent_turns_live_lease_idx")
      .on(table.leaseExpiresAt)
      .where(sql`${table.status} IN ${liveStates} AND ${table.leaseExpiresAt} IS NOT NULL`),
    index("agent_turns_live_device_idx")
      .on(table.ownerUserId, table.leaseDeviceId)
      .where(sql`${table.status} IN ${liveStates}`),
    check(
      "agent_turns_activity_check",
      sql`${table.activity} IS NULL OR length(${table.activity}) <= ${sql.raw(String(agentActivityMaxLength))}`,
    ),
    check(
      "agent_turns_counts_check",
      sql`${table.attempt} >= 1 AND ${table.generation} >= 1 AND ${table.recoveries} >= 0`,
    ),
    check(
      "agent_turns_lease_check",
      sql`(${table.leaseDeviceId} IS NULL) = (${table.leaseExpiresAt} IS NULL)`,
    ),
  ],
);

/**
 * The messages a turn answered, as the host reported them when the turn started. Owner views show
 * them as the turn's sources. A message's deletion removes it here.
 */
export const agentTurnSourceMessages = pgTable(
  "agent_turn_source_messages",
  {
    organizationId: text("organization_id").notNull(),
    turnId: uuid("turn_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
  },
  (table) => [
    foreignKey({
      name: "agent_turn_source_messages_turn_fk",
      columns: [table.organizationId, table.turnId],
      foreignColumns: [agentTurns.organizationId, agentTurns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_turn_source_messages_message_fk",
      columns: [table.conversationId, table.messageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    primaryKey({ columns: [table.turnId, table.messageId] }),
    // Deleting a conversation removes its messages, and their rows here.
    index("agent_turn_source_messages_message_idx").on(table.conversationId, table.messageId),
  ],
);
