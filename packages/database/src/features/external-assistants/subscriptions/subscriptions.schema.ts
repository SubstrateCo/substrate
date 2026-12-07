import type { ActivityField, EventGroup } from "@substrate/contracts/activity";
import type {
  CreatedSubscriptionScope,
  SubscriptionPauseReason,
  SubscriptionStatus,
} from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import { idColumn } from "../../../core/ids";
import { organization } from "../../../core/organizations/schema";
import { messagingConversations } from "../../messaging/schema";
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

/**
 * Record events and channel or group messages an external assistant wants to hear about. The
 * rules are those of `agent_subscriptions`; matching events become `subscription` inbox items.
 */
export const externalSubscriptions = pgTable(
  "external_subscriptions",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    assistantId: uuid("assistant_id")
      .notNull()
      .references(() => externalAssistants.id, { onDelete: "cascade" }),
    scope: text("scope").$type<CreatedSubscriptionScope>().notNull(),
    /** The record of a record scope, or the access container of a container scope. */
    scopeEntityId: uuid("scope_entity_id"),
    /** The channel or group of a conversation scope. */
    scopeConversationId: uuid("scope_conversation_id"),
    /** The record types of a type scope. */
    entityTypes: jsonb("entity_types").$type<EntityType[]>().notNull().default([]),
    groups: jsonb("groups").$type<EventGroup[]>().notNull(),
    /** Narrows content events to changes of any of these fields. Empty: every content event. */
    changedFields: jsonb("changed_fields").$type<ActivityField[]>().notNull().default([]),
    /** Events made by other agents match only when the owner allowed it. */
    includeAgents: boolean("include_agents").notNull().default(false),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    pauseReason: text("pause_reason").$type<SubscriptionPauseReason>(),
    instructions: text("instructions").notNull(),
    eventsMatched: integer("events_matched").notNull().default(0),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    /**
     * The number of the subscription's newest inbox item, whose dedupe key is
     * `subscription:<id>:<itemSequence>`. 0: none yet. Events join that item while it is
     * unhandled and has room; otherwise the next number starts a new one.
     */
    itemSequence: integer("item_sequence").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // The assistant's actor is in the subscription's organization.
    foreignKey({
      name: "external_subscriptions_actor_fk",
      columns: [table.organizationId, table.assistantId],
      foreignColumns: [actors.organizationId, actors.externalAssistantId],
    }),
    foreignKey({
      name: "external_subscriptions_scope_entity_fk",
      columns: [table.organizationId, table.scopeEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "external_subscriptions_scope_conversation_fk",
      columns: [table.organizationId, table.scopeConversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("cascade"),
    check(
      "external_subscriptions_target_check",
      sql`(${table.scope} IN ('record', 'container')) = (${table.scopeEntityId} IS NOT NULL)
        AND (${table.scope} = 'conversation') = (${table.scopeConversationId} IS NOT NULL)
        AND (${table.scope} = 'type') = (jsonb_array_length(${table.entityTypes}) > 0)`,
    ),
    check("external_subscriptions_groups_check", sql`jsonb_array_length(${table.groups}) > 0`),
    check(
      "external_subscriptions_pause_check",
      sql`(${table.status} = 'paused') = (${table.pauseReason} IS NOT NULL)`,
    ),
    check(
      "external_subscriptions_counts_check",
      sql`${table.eventsMatched} >= 0 AND ${table.itemSequence} >= 0`,
    ),
    // subscribe: the assistant's subscription to a record or container, at most one.
    uniqueIndex("external_subscriptions_target_unique")
      .on(table.assistantId, table.scope, table.scopeEntityId)
      .where(sql`${table.scopeEntityId} IS NOT NULL`),
    // subscribe: the assistant's subscription to a conversation, at most one.
    uniqueIndex("external_subscriptions_conversation_unique")
      .on(table.assistantId, table.scopeConversationId)
      .where(sql`${table.scopeConversationId} IS NOT NULL`),
    // The matcher: subscriptions on a message's conversation. It also serves the foreign key
    // when a conversation is deleted.
    index("external_subscriptions_scope_conversation_idx")
      .on(table.scopeConversationId)
      .where(sql`${table.scopeConversationId} IS NOT NULL`),
    // The matcher and the activity probe: subscriptions on the written records or on their
    // access containers. It also serves the foreign key when a record is deleted.
    index("external_subscriptions_scope_entity_idx")
      .on(table.organizationId, table.scopeEntityId)
      .where(sql`${table.scopeEntityId} IS NOT NULL`),
    // The matcher and the activity probe: an organization's type subscriptions.
    index("external_subscriptions_type_idx")
      .on(table.organizationId)
      .where(sql`${table.scope} = 'type'`),
    // list_subscriptions, the 50-per-assistant limit and the assistant's deletion.
    index("external_subscriptions_assistant_idx").on(table.assistantId, table.createdAt),
  ],
);
