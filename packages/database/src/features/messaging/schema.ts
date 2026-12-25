import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { NotificationLevel } from "@substrate/contracts/notifications/preferences";

import { actors, actorType } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { searchDocument, trigramKey } from "../../core/search/indexing";
import { messagingChannels } from "./channels.schema";
import { messagingSidebarSections } from "./sidebar/sidebar.schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const messagingConversations = pgTable(
  "messaging_conversations",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ConversationKind>().notNull(),
    channelEntityId: uuid("channel_entity_id"),
    /** The record whose discussion this is. Its readers read the discussion. */
    subjectEntityId: uuid("subject_entity_id"),
    dmKey: text("dm_key"),
    name: text("name"),
    private: boolean("private").default(true).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    version: integer("version").default(0).notNull(),
  },
  (table) => [
    unique("messaging_conversation_organization_unique").on(table.organizationId, table.id),
    unique("messaging_conversation_subject_unique").on(table.subjectEntityId),
    foreignKey({
      name: "messaging_conversation_channel_fk",
      columns: [table.organizationId, table.channelEntityId],
      foreignColumns: [messagingChannels.organizationId, messagingChannels.entityId],
    }).onDelete("cascade"),
    check(
      "messaging_conversation_channel_check",
      sql`(${table.channelEntityId} IS NOT NULL) = (${table.kind} = 'channel') AND (${table.channelEntityId} IS NULL OR ${table.channelEntityId} = ${table.id})`,
    ),
    foreignKey({
      name: "messaging_conversation_subject_fk",
      columns: [table.organizationId, table.subjectEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    check(
      "messaging_discussion_check",
      sql`(${table.subjectEntityId} IS NOT NULL) = (${table.kind} = 'discussion') AND (${table.subjectEntityId} IS NULL OR (${table.private} AND ${table.dmKey} IS NULL))`,
    ),
    uniqueIndex("messaging_conversations_dm_key_unique")
      .on(table.dmKey)
      .where(sql`${table.dmKey} IS NOT NULL`),
    check("messaging_visibility_check", sql`${table.kind} = 'channel' OR ${table.private}`),
    check("messaging_channel_name_check", sql`${table.kind} <> 'channel' OR ${table.name} IS NULL`),
    index("messaging_conversations_name_trgm_idx").using(
      "gin",
      sql`${trigramKey(table.name)} gin_trgm_ops`,
    ),
    // Deleting a channel entity cascades to its conversation through this composite foreign key.
    index("messaging_conversations_channel_idx")
      .on(table.organizationId, table.channelEntityId)
      .where(sql`${table.channelEntityId} IS NOT NULL`),
  ],
);

export const messagingParticipants = pgTable(
  "messaging_participants",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => messagingConversations.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id),
    actorEntityId: uuid("actor_entity_id").notNull(),
    actorType: actorType("actor_type").notNull(),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    leftAt: timestamp("left_at", { withTimezone: true }),
    notificationLevel: text("notification_level").$type<NotificationLevel>(),
    notificationsMutedUntil: timestamp("notifications_muted_until", { withTimezone: true }),
    /** The participant's own sidebar section. Null keeps the conversation in a built-in one. */
    sidebarSectionId: uuid("sidebar_section_id"),
    /**
     * The participant's own place for the conversation in its section: a fractional index that
     * sorts by code unit, so a move writes only the moved row. Null sorts after every key, by
     * creation time. Moving to another section clears it.
     */
    sidebarSortKey: text("sidebar_sort_key"),
    /**
     * When the participant hid the conversation from their sidebar. A message after this time
     * shows it again. Hiding deletes nothing and changes nothing for other participants.
     */
    sidebarHiddenAt: timestamp("sidebar_hidden_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.actorEntityId] }),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId, table.actorType],
      foreignColumns: [actors.organizationId, actors.entityId, actors.type],
    }),
    // A participant can file the conversation only into a section of its own.
    foreignKey({
      name: "messaging_participants_sidebar_section_fk",
      columns: [table.organizationId, table.actorEntityId, table.sidebarSectionId],
      foreignColumns: [
        messagingSidebarSections.organizationId,
        messagingSidebarSections.actorEntityId,
        messagingSidebarSections.id,
      ],
    }),
    // Deleting a section clears its conversations first.
    index("messaging_participants_sidebar_section_idx")
      .on(table.sidebarSectionId)
      .where(sql`${table.sidebarSectionId} IS NOT NULL`),
    index("messaging_participants_actor_idx").on(table.actorEntityId),
    // Deleting an organization checks for its participants in other organizations' conversations.
    index("messaging_participants_organization_idx").on(table.organizationId),
  ],
);

export const messagingMessages = pgTable(
  "messaging_messages",
  {
    id: idColumn(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => messagingConversations.id, { onDelete: "cascade" }),
    authorActorEntityId: uuid("author_actor_entity_id").notNull(),
    authorOrganizationId: text("author_organization_id").notNull(),
    body: text("body").notNull(),
    mentionedActorIds: uuid("mentioned_actor_ids")
      .array()
      .notNull()
      .generatedAlwaysAs(sql`public.extract_person_mention_ids(body)`),
    requestId: uuid("request_id"),
    threadId: uuid("thread_id"),
    isRoot: boolean("is_root").generatedAlwaysAs(sql`thread_id IS NULL`),
    threadRoot: boolean("thread_root").default(true).notNull(),
    originTurnId: uuid("origin_turn_id"),
    attentionDueAt: timestamp("attention_due_at", { withTimezone: true }),
    replyToMessageId: uuid("reply_to_message_id"),
    needsMention: boolean("needs_mention").notNull().default(false),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** A settled root folds in the timeline. Replies keep it settled until someone reopens it. */
    settledAt: timestamp("settled_at", { withTimezone: true }),
    settledByActorEntityId: uuid("settled_by_actor_entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("messaging_message_conversation_unique").on(table.conversationId, table.id),
    index("messaging_reply_target_idx")
      .on(table.replyToMessageId, table.conversationId)
      .where(sql`${table.replyToMessageId} is not null`),
    foreignKey({
      name: "messaging_reply_target_fk",
      columns: [table.conversationId, table.replyToMessageId],
      foreignColumns: [table.conversationId, table.id],
    }).onUpdate("cascade"),
    check(
      "messaging_reply_requires_thread",
      sql`${table.replyToMessageId} is null or ${table.threadId} is not null`,
    ),
    index("messaging_attention_due_idx")
      .on(table.attentionDueAt)
      .where(sql`${table.attentionDueAt} IS NOT NULL`),
    unique("messaging_message_author_unique").on(
      table.conversationId,
      table.id,
      table.authorOrganizationId,
      table.authorActorEntityId,
    ),
    unique("messaging_actor_message_request_unique").on(table.authorActorEntityId, table.requestId),
    foreignKey({
      columns: [table.authorOrganizationId, table.authorActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    unique("messaging_message_root_unique").on(table.conversationId, table.id, table.isRoot),
    // A thread that moves to another conversation takes its replies along.
    foreignKey({
      name: "messaging_thread_root_fk",
      columns: [table.conversationId, table.threadId, table.threadRoot],
      foreignColumns: [table.conversationId, table.id, table.isRoot],
    }).onUpdate("cascade"),
    foreignKey({
      name: "messaging_message_settled_by_fk",
      columns: [table.conversationId, table.settledByActorEntityId],
      foreignColumns: [messagingParticipants.conversationId, messagingParticipants.actorEntityId],
    }),
    check(
      "messaging_settled_check",
      sql`(${table.settledAt} IS NULL) = (${table.settledByActorEntityId} IS NULL) AND (${table.settledAt} IS NULL OR ${table.threadId} IS NULL)`,
    ),
    check("messaging_thread_root_check", sql`${table.threadRoot}`),
    check("messaging_deleted_body_check", sql`${table.deletedAt} IS NULL OR ${table.body} = ''`),
    index("messaging_messages_search_idx").using("gin", searchDocument(table.body)),
    index("messaging_message_mentioned_actors_idx")
      .using("gin", table.mentionedActorIds)
      .where(sql`cardinality(${table.mentionedActorIds}) > 0`),
    index("messaging_message_thread_idx").on(
      table.conversationId,
      table.threadId,
      table.createdAt,
      table.id,
    ),
    index("messaging_message_origin_turn_idx")
      .on(table.originTurnId)
      .where(sql`${table.originTurnId} IS NOT NULL`),
    index("messaging_message_conversation_created_idx").on(table.conversationId, table.createdAt),
    // Profile reads look for an actor's messages in a conversation.
    index("messaging_message_author_idx").on(table.conversationId, table.authorActorEntityId),
    index("messaging_message_unread_idx")
      .on(table.conversationId, table.createdAt, table.id, table.authorActorEntityId)
      .where(sql`${table.deletedAt} IS NULL`),
    // Removing a participant checks the settled-by key without reading every message.
    index("messaging_message_settled_by_idx")
      .on(table.conversationId, table.settledByActorEntityId)
      .where(sql`${table.settledByActorEntityId} IS NOT NULL`),
  ],
);

export const messagingReactions = pgTable(
  "messaging_reactions",
  {
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    emoji: text("emoji").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.actorEntityId, table.emoji] }),
    foreignKey({
      columns: [table.conversationId, table.messageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    // Profile reads look for an actor's reactions in a conversation.
    index("messaging_reactions_participant_idx").on(table.conversationId, table.actorEntityId),
  ],
);
