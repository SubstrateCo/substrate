import type { ActivityField, EventGroup } from "@substrate/contracts/activity";
import {
  subscriptionLimits,
  type SubscriptionLevel,
  type SubscriptionCreator,
  type SubscriptionPauseReason,
  type SubscriptionScope,
  type SubscriptionStatus,
} from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";

import { entities } from "../../../core/entities/schema";
import { idColumn } from "../../../core/ids";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const limit = (name: "instructions" | "notes") => sql.raw(String(subscriptionLimits[name]));

/**
 * Record events an agent wants to hear about. Matching events start background turns in the
 * session `subscription:<id>`, which admission creates; the session is found by its key.
 */
export const agentSubscriptions = pgTable(
  "agent_subscriptions",
  {
    id: idColumn(),
    ...agentWorkColumns(),
    scope: text("scope").$type<SubscriptionScope>().notNull(),
    /** The record of a record scope, or the access container of a container scope. */
    scopeEntityId: uuid("scope_entity_id"),
    /** The record types of a type scope. */
    entityTypes: jsonb("entity_types").$type<EntityType[]>().notNull().default([]),
    groups: jsonb("groups").$type<EventGroup[]>().notNull(),
    /** Narrows content events to changes of any of these fields. Empty: every content event. */
    changedFields: jsonb("changed_fields").$type<ActivityField[]>().notNull().default([]),
    /** Events made by other agents match only when the owner allowed it. */
    includeAgents: boolean("include_agents").notNull().default(false),
    level: text("level").$type<SubscriptionLevel>().notNull().default("report"),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    pauseReason: text("pause_reason").$type<SubscriptionPauseReason>(),
    createdBy: text("created_by").$type<SubscriptionCreator>().notNull(),
    instructions: text("instructions").notNull().default(""),
    notes: text("notes").notNull().default(""),
    destinationConversationId: uuid("destination_conversation_id").notNull(),
    destinationThreadId: uuid("destination_thread_id"),
    eventsMatched: integer("events_matched").notNull().default(0),
    eventsSkipped: integer("events_skipped").notNull().default(0),
    /**
     * Turns and proposals before this time do not count toward the automatic pause and demotion.
     * A level change or a resume moves it.
     */
    noiseSince: timestamp("noise_since", { withTimezone: true }).defaultNow().notNull(),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    ...agentWorkForeignKeys(table, "agent_subscriptions"),
    foreignKey({
      name: "agent_subscriptions_scope_entity_fk",
      columns: [table.organizationId, table.scopeEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_subscriptions_destination_conversation_fk",
      columns: [table.destinationConversationId],
      foreignColumns: [messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_subscriptions_destination_thread_fk",
      columns: [table.destinationConversationId, table.destinationThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    }).onDelete("cascade"),
    check(
      "agent_subscriptions_target_check",
      sql`(${table.scope} IN ('record', 'container')) = (${table.scopeEntityId} IS NOT NULL)
        AND (${table.scope} = 'type') = (jsonb_array_length(${table.entityTypes}) > 0)
        AND (${table.scope} = 'responsible') = (${table.createdBy} = 'system')`,
    ),
    check("agent_subscriptions_groups_check", sql`jsonb_array_length(${table.groups}) > 0`),
    check(
      "agent_subscriptions_pause_check",
      sql`(${table.status} = 'paused') = (${table.pauseReason} IS NOT NULL)`,
    ),
    check(
      "agent_subscriptions_text_check",
      sql`length(${table.instructions}) <= ${limit("instructions")} AND length(${table.notes}) <= ${limit("notes")}`,
    ),
    check(
      "agent_subscriptions_counts_check",
      sql`${table.eventsMatched} >= 0 AND ${table.eventsSkipped} >= 0`,
    ),
    // One system subscription per agent. The matcher finds it by the responsible actor.
    uniqueIndex("agent_subscriptions_responsible_unique")
      .on(table.agentActorEntityId)
      .where(sql`${table.scope} = 'responsible'`),
    uniqueIndex("agent_subscriptions_target_unique")
      .on(table.userAgentId, table.scope, table.scopeEntityId)
      .where(sql`${table.scopeEntityId} IS NOT NULL`),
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
