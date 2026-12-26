import type { ActivityField, EventGroup } from "@substrate/contracts/activity";
import {
  type SubscriptionCreator,
  type SubscriptionAction,
  type SubscriptionMode,
  type SubscriptionPauseReason,
  type SubscriptionScope,
  type SubscriptionStatus,
} from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { entities } from "../../../core/entities/schema";
import { idColumn } from "../../../core/ids";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
import { sql } from "drizzle-orm";
import {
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

export type SubscriptionFilter = {
  groups: EventGroup[];
  changedFields: ActivityField[];
  actions?: SubscriptionAction[];
  taskStatus: TaskStatus | null;
  rootMessagesOnly: boolean;
};

/**
 * Record events and channel or group messages an agent of either kind wants to hear about. They
 * reach the agent by its kind (`agent_subscriptions_delivery_check`): a harness agent's matching
 * events start background turns in the session `subscription:<id>`, which admission creates and
 * which posts to the destination; an external agent's become `subscription` inbox items, numbered
 * by `item_sequence`.
 */
export const agentSubscriptions = pgTable(
  "agent_subscriptions",
  {
    id: idColumn(),
    ...agentWorkColumns(),
    scope: text("scope").$type<SubscriptionScope>().notNull(),
    /** The record of a record scope, or the access container of a container scope. */
    scopeEntityId: uuid("scope_entity_id"),
    /** The channel or group of a conversation scope. */
    scopeConversationId: uuid("scope_conversation_id"),
    /** The watched root, not the report destination. Null: the whole conversation. */
    scopeThreadId: uuid("scope_thread_id"),
    /** The record types of a type scope. */
    entityTypes: jsonb("entity_types").$type<EntityType[]>().notNull().default([]),
    filter: jsonb("filter").$type<SubscriptionFilter>().notNull(),
    mode: text("mode").$type<SubscriptionMode>().notNull().default("observation"),
    revision: integer("revision").notNull().default(1),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    pauseReason: text("pause_reason").$type<SubscriptionPauseReason>(),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    createdBy: text("created_by").$type<SubscriptionCreator>().notNull(),
    /** A bounded slot per agent. Null for manually created and responsible subscriptions. */
    automaticSlot: integer("automatic_slot"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    instructions: text("instructions").notNull().default(""),
    /** Where a harness agent's subscription turns post. Null: an external agent's, which has none. */
    destinationConversationId: uuid("destination_conversation_id"),
    destinationThreadId: uuid("destination_thread_id"),
    /**
     * An external agent's subscription only: the number of its newest inbox item, whose dedupe key
     * is `subscription:<id>:<itemSequence>`. 0: none yet. Events join that item while it is
     * unhandled and has room; otherwise the next number starts a new one.
     */
    itemSequence: integer("item_sequence"),
    eventsMatched: integer("events_matched").notNull().default(0),
    eventsSkipped: integer("events_skipped").notNull().default(0),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    /** The rate limit's state: when the whole burst is back. Null: it is back. */
    burstFullAt: timestamp("burst_full_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("agent_subscriptions_organization_id_unique").on(table.organizationId, table.id),
    ...agentWorkForeignKeys(table, "agent_subscriptions"),
    foreignKey({
      name: "agent_subscriptions_scope_entity_fk",
      columns: [table.organizationId, table.scopeEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_subscriptions_scope_conversation_fk",
      // Partner channel follows stay in the agent's workspace; sharing checks authorize access.
      columns: [table.scopeConversationId],
      foreignColumns: [messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_subscriptions_scope_thread_fk",
      columns: [table.scopeConversationId, table.scopeThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "agent_subscriptions_destination_conversation_fk",
      columns: [table.destinationConversationId],
      foreignColumns: [messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_subscriptions_destination_thread_fk",
      columns: [table.destinationConversationId, table.destinationThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    check(
      "agent_subscriptions_target_check",
      sql`(${table.scope} IN ('record', 'container')) = (${table.scopeEntityId} IS NOT NULL)
        AND (${table.scope} = 'conversation') = (${table.scopeConversationId} IS NOT NULL)
        AND (${table.scope} = 'type') = (jsonb_array_length(${table.entityTypes}) > 0)
        AND (${table.scope} = 'responsible') = (${table.createdBy} = 'system')`,
    ),
    check(
      "agent_subscriptions_automatic_check",
      sql`(${table.automaticSlot} IS NULL AND ${table.expiresAt} IS NULL)
        OR (${table.automaticSlot} IS NOT NULL AND ${table.automaticSlot} BETWEEN 1 AND 50
          AND ${table.expiresAt} IS NOT NULL AND ${table.scope} = 'conversation'
          AND ${table.scopeThreadId} IS NOT NULL AND ${table.createdBy} = 'owner')`,
    ),
    uniqueIndex("agent_subscriptions_automatic_slot_unique")
      .on(table.userAgentId, table.automaticSlot)
      .where(sql`${table.automaticSlot} IS NOT NULL`),
    index("agent_subscriptions_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.expiresAt} IS NOT NULL`),
    check(
      "agent_subscriptions_filter_check",
      sql`(${table.filter} ?& array['groups', 'changedFields', 'taskStatus', 'rootMessagesOnly'])
        AND jsonb_array_length(${table.filter}->'groups') > 0
        AND jsonb_typeof(${table.filter}->'changedFields') = 'array'
        AND jsonb_typeof(${table.filter}->'taskStatus') IN ('string', 'null')
        AND jsonb_typeof(${table.filter}->'rootMessagesOnly') = 'boolean'`,
    ),
    check(
      "agent_subscriptions_thread_check",
      sql`${table.scopeThreadId} IS NULL OR ${table.scopeConversationId} IS NOT NULL`,
    ),
    check(
      "agent_subscriptions_root_only_check",
      sql`${table.filter}->'rootMessagesOnly' = 'false'::jsonb OR (${table.scope} = 'conversation' AND ${table.scopeThreadId} IS NULL)`,
    ),
    check(
      "agent_subscriptions_pause_check",
      sql`(${table.status} = 'paused') = (${table.pauseReason} IS NOT NULL)`,
    ),
    check(
      "agent_subscriptions_counts_check",
      sql`${table.eventsMatched} >= 0 AND ${table.eventsSkipped} >= 0`,
    ),
    // How events reach the agent: turns that post to a destination (a harness agent's), or inbox
    // items (an external agent's), which have no turns to rate-limit. Only the create paths know
    // the agent's kind (`createSubscription`, `ensureResponsibleSubscription`).
    check(
      "agent_subscriptions_delivery_check",
      sql`(${table.destinationConversationId} IS NULL) = (${table.itemSequence} IS NOT NULL)
        AND (${table.destinationConversationId} IS NOT NULL OR ${table.destinationThreadId} IS NULL)
        AND (${table.itemSequence} IS NULL OR (${table.itemSequence} >= 0
          AND ${table.lastFiredAt} IS NULL
          AND ${table.burstFullAt} IS NULL))`,
    ),
    // One system subscription per agent. The matcher finds it by the responsible actor.
    uniqueIndex("agent_subscriptions_responsible_unique")
      .on(table.agentActorEntityId)
      .where(sql`${table.scope} = 'responsible'`),
    uniqueIndex("agent_subscriptions_target_unique")
      .on(table.userAgentId, table.scope, table.scopeEntityId)
      .where(sql`${table.scopeEntityId} IS NOT NULL`),
    uniqueIndex("agent_subscriptions_conversation_unique")
      .on(table.userAgentId, table.scopeConversationId)
      .where(sql`${table.scopeConversationId} IS NOT NULL AND ${table.scopeThreadId} IS NULL`),
    uniqueIndex("agent_subscriptions_thread_unique")
      .on(table.userAgentId, table.scopeConversationId, table.scopeThreadId)
      .where(sql`${table.scopeThreadId} IS NOT NULL`),
    // The matcher: subscriptions on a message's conversation. It also serves the foreign key
    // when a conversation is deleted.
    index("agent_subscriptions_scope_conversation_idx")
      .on(table.scopeConversationId)
      .where(sql`${table.scopeConversationId} IS NOT NULL`),
    // The matcher: subscriptions on the written records or on their access containers.
    index("agent_subscriptions_scope_entity_idx")
      .on(table.organizationId, table.scopeEntityId)
      .where(sql`${table.scopeEntityId} IS NOT NULL`),
    // The matcher: an organization's type subscriptions.
    index("agent_subscriptions_type_idx")
      .on(table.organizationId)
      .where(sql`${table.scope} = 'type'`),
    // An agent's list, its limit and its deletion.
    index("agent_subscriptions_agent_idx").on(table.userAgentId, table.createdAt),
  ],
);
