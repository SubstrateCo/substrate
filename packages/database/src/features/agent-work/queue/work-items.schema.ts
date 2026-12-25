import type {
  InboxLane,
  InboxSource,
  InboxSourceRef,
  InboxStatus,
} from "@substrate/contracts/agent-work";

import { idColumn } from "../../../core/ids";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
import { agentTurns } from "../turns/turns.schema";
import { agentSessions } from "./sessions.schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const agentWorkItems = pgTable(
  "agent_work_items",
  {
    id: idColumn(),
    ...agentWorkColumns(),
    sessionId: uuid("session_id").notNull(),
    goalTurnId: uuid("goal_turn_id"),
    collaborationRootTurnId: uuid("collaboration_root_turn_id"),
    source: text("source").$type<InboxSource>().notNull(),
    sourceRef: jsonb("source_ref").$type<InboxSourceRef>().notNull(),
    subscriptionId: uuid("subscription_id").generatedAlwaysAs(
      sql`substring(source_ref->>'subscriptionId' from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid`,
    ),
    subscriptionRevision: integer("subscription_revision").generatedAlwaysAs(
      sql`CASE WHEN (source_ref->>'revision') ~ '^[0-9]+$' THEN (source_ref->>'revision')::integer END`,
    ),
    parentTurnId: uuid("parent_turn_id").generatedAlwaysAs(
      sql`substring(coalesce(source_ref->>'setInTurnId', source_ref->>'turnId') from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid`,
    ),
    body: text("body"),
    lane: text("lane").$type<InboxLane>().notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    availableAt: timestamp("available_at", { withTimezone: true }).notNull(),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    status: text("status").$type<InboxStatus>().notNull().default("pending"),
    held: boolean("held").notNull().default(false),
    steered: boolean("steered").notNull().default(false),
    reason: text("reason"),
    /** Subscription items: the agent-to-agent hops that led to the events. 0: a person wrote them. */
    agentHops: integer("agent_hops").notNull().default(0),
    turnId: uuid("turn_id").references(() => agentTurns.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    ...agentWorkForeignKeys(table, "agent_work_items"),
    foreignKey({
      name: "agent_work_items_collaboration_fk",
      columns: [table.organizationId, table.collaborationRootTurnId],
      foreignColumns: [agentTurns.organizationId, agentTurns.id],
    }).onDelete("cascade"),
    index("agent_work_items_collaboration_idx")
      .on(table.collaborationRootTurnId)
      .where(sql`${table.collaborationRootTurnId} is not null`),
    foreignKey({
      name: "agent_work_items_goal_fk",
      columns: [table.organizationId, table.goalTurnId],
      foreignColumns: [agentTurns.organizationId, agentTurns.id],
    }).onDelete("cascade"),
    index("agent_work_items_goal_idx")
      .on(table.organizationId, table.goalTurnId)
      .where(sql`${table.goalTurnId} is not null`),
    foreignKey({
      name: "agent_work_items_session_fk",
      columns: [table.organizationId, table.userAgentId, table.sessionId],
      foreignColumns: [agentSessions.organizationId, agentSessions.userAgentId, agentSessions.id],
    }).onDelete("cascade"),
    unique("agent_work_items_dedupe_unique").on(table.userAgentId, table.dedupeKey),
    uniqueIndex("agent_work_items_pending_thread_unique")
      .on(
        table.sessionId,
        table.subscriptionId,
        table.subscriptionRevision,
        sql`(${table.sourceRef}->'thread'->>'id')`,
        sql`coalesce(${table.goalTurnId}, ${table.sessionId})`,
        sql`coalesce(${table.collaborationRootTurnId}, ${table.sessionId})`,
      )
      .where(
        sql`${table.source} = 'subscription_event' AND ${table.status} = 'pending' AND ${table.turnId} IS NULL AND ${table.sourceRef}->'thread' IS NOT NULL AND ${table.sourceRef}->'thread'->>'sealed' IS NULL`,
      ),
    uniqueIndex("agent_work_items_live_reflect_unique")
      .on(table.organizationId, table.userAgentId)
      .where(
        sql`${table.source} = 'reflect' AND ${table.status} IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain')`,
      ),
    index("agent_work_items_claimable_idx")
      .on(table.userAgentId, table.availableAt)
      .where(sql`${table.status} IN ('pending', 'confirmed_unconsumed')`),
    index("agent_work_items_uncertain_idx")
      .on(table.organizationId, table.userAgentId)
      .where(sql`${table.status} = 'uncertain'`),
    // Attention and Needs you read an owner's few uncertain or held subscription items directly.
    index("agent_work_items_owner_uncertain_idx")
      .on(table.ownerUserId, table.organizationId, table.createdAt, table.id)
      .where(sql`${table.status} = 'uncertain'`),
    index("agent_work_items_owner_pending_sub_idx")
      .on(table.ownerUserId, table.organizationId)
      .where(
        sql`${table.status} = 'pending' AND ${table.turnId} IS NULL AND ${table.source} = 'subscription_event' AND ${table.agentHops} = 0`,
      ),
    index("agent_work_items_session_idx").on(table.sessionId, table.status),
    // Wake, memory review and subscription review checks find an agent's few items of these
    // sources without reading its whole history.
    index("agent_work_items_agent_source_idx")
      .on(table.userAgentId, table.source, table.createdAt)
      .where(sql`${table.source} IN ('self_wake', 'reflect', 'subscription_review')`),
    index("agent_work_items_turn_idx").on(table.turnId),
    index("agent_work_items_subscription_idx")
      .on(table.userAgentId, table.subscriptionId)
      .where(
        sql`${table.subscriptionId} IS NOT NULL AND ${table.status} IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain')`,
      ),
    index("agent_work_items_parent_turn_idx")
      .on(table.sessionId, table.parentTurnId)
      .where(sql`${table.parentTurnId} IS NOT NULL`),
    check("agent_work_items_dedupe_check", sql`length(${table.dedupeKey}) BETWEEN 1 AND 300`),
    check(
      "agent_work_items_body_check",
      sql`${table.body} IS NULL OR length(${table.body}) <= 20000`,
    ),
    check("agent_work_items_deadline_check", sql`${table.availableAt} <= ${table.deadlineAt}`),
  ],
);
