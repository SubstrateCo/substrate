import type { MeetingDirection, MeetingTrackKind } from "@substrate/contracts/meetings";

import { actors } from "../../core/actors/schema";
import { idColumn } from "../../core/ids";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const meetingCalls = pgTable(
  "meeting_calls",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    conversationId: uuid("conversation_id"),
    messageId: uuid("message_id"),
    threadId: uuid("thread_id"),
    scopeThreadId: uuid("scope_thread_id"),
    hostActorEntityId: uuid("host_actor_entity_id").notNull(),
    hostOrganizationId: text("host_organization_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    version: integer("version").default(0).notNull(),
  },
  (t) => [
    unique("meeting_call_organization_unique").on(t.organizationId, t.id),
    // The migration limits SET NULL to conversation_id so durable media cleanup survives deletion.
    foreignKey({
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("set null"),
    foreignKey({
      name: "meeting_call_message_fk",
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    }).onDelete("set null"),
    foreignKey({
      name: "meeting_call_thread_fk",
      columns: [t.conversationId, t.threadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    }).onDelete("set null"),
    foreignKey({
      name: "meeting_call_scope_thread_fk",
      columns: [t.conversationId, t.scopeThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    }).onDelete("set null"),
    unique("meeting_call_message_unique").on(t.messageId),
    // Message edits, moves and deletions check that no call uses the message as its chat root.
    index("meeting_call_thread_idx").on(t.threadId),
    // Conversation and message deletes and thread moves find the calls of a conversation or
    // scoped to a thread through their foreign keys.
    index("meeting_call_conversation_idx").on(t.conversationId, t.scopeThreadId),
    foreignKey({
      columns: [t.hostOrganizationId, t.hostActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    // Deleting an actor checks for the calls it hosts; the organization purge finds them too.
    index("meeting_call_host_idx").on(t.hostOrganizationId, t.hostActorEntityId),
    uniqueIndex("meeting_call_live_unique")
      .on(t.conversationId)
      .where(sql`${t.endedAt} IS NULL AND ${t.scopeThreadId} IS NULL`),
    uniqueIndex("meeting_call_thread_live_unique")
      .on(t.conversationId, t.scopeThreadId)
      .where(sql`${t.endedAt} IS NULL AND ${t.scopeThreadId} IS NOT NULL`),
  ],
);

export const meetingEndpoints = pgTable(
  "meeting_endpoints",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    callId: uuid("call_id").notNull(),
    actorOrganizationId: text("actor_organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    removed: boolean("removed").default(false).notNull(),
    receiveAudio: boolean("receive_audio").default(false).notNull(),
    receiveVideo: boolean("receive_video").default(false).notNull(),
    receiveScreen: boolean("receive_screen").default(false).notNull(),
    microphoneEnabled: boolean("microphone_enabled").default(false).notNull(),
    cameraEnabled: boolean("camera_enabled").default(false).notNull(),
    screenEnabled: boolean("screen_enabled").default(false).notNull(),
    turnUsername: text("turn_username"),
  },
  (t) => [
    unique("meeting_endpoint_organization_unique").on(t.organizationId, t.id),
    foreignKey({
      columns: [t.organizationId, t.callId],
      foreignColumns: [meetingCalls.organizationId, meetingCalls.id],
    }),
    foreignKey({
      columns: [t.actorOrganizationId, t.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    // Deleting an actor checks its endpoints, ended ones included; the organization purge finds
    // its people's endpoints in other calls by the organization.
    index("meeting_endpoint_actor_idx").on(t.actorOrganizationId, t.actorEntityId),
    uniqueIndex("meeting_endpoint_live_actor_unique")
      .on(t.callId, t.actorEntityId)
      .where(sql`${t.endedAt} IS NULL`),
    index("meeting_endpoint_live_actor_idx")
      .on(t.actorEntityId)
      .where(sql`${t.endedAt} IS NULL`),
    index("meeting_endpoint_call_idx").on(t.callId, t.id),
    index("meeting_endpoint_turn_cleanup_idx")
      .on(t.id)
      .where(sql`${t.endedAt} IS NOT NULL AND ${t.turnUsername} IS NOT NULL`),
  ],
);

export const meetingConnections = pgTable(
  "meeting_connections",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    endpointId: uuid("endpoint_id").notNull(),
    direction: text("direction").$type<MeetingDirection>().notNull(),
    providerSessionId: text("provider_session_id"),
    operationId: uuid("operation_id"),
    operationUntil: timestamp("operation_until", { withTimezone: true }),
    needsAnswer: boolean("needs_answer").default(false).notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    cleanupAt: timestamp("cleanup_at", { withTimezone: true }),
  },
  (t) => [
    unique("meeting_connection_organization_unique").on(t.organizationId, t.id),
    unique("meeting_connection_endpoint_unique").on(t.organizationId, t.endpointId, t.id),
    foreignKey({
      columns: [t.organizationId, t.endpointId],
      foreignColumns: [meetingEndpoints.organizationId, meetingEndpoints.id],
    }),
    uniqueIndex("meeting_connection_live_direction_unique")
      .on(t.endpointId, t.direction)
      .where(sql`${t.retiredAt} IS NULL`),
    index("meeting_connection_cleanup_idx")
      .on(t.cleanupAt)
      .where(sql`${t.providerSessionId} IS NOT NULL`),
  ],
);

export const meetingTracks = pgTable(
  "meeting_tracks",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    endpointId: uuid("endpoint_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    sourceTrackId: uuid("source_track_id"),
    kind: text("kind").$type<MeetingTrackKind>().notNull(),
    providerTrackName: text("provider_track_name"),
    mid: text("mid"),
    state: text("state")
      .$type<"pending" | "active" | "closing" | "closed">()
      .default("pending")
      .notNull(),
    /** Others cannot see or pull this publication until its publisher reports media sending. */
    awaitingMedia: boolean("awaiting_media").default(false).notNull(),
  },
  (t) => [
    unique("meeting_track_organization_unique").on(t.organizationId, t.id),
    foreignKey({
      columns: [t.organizationId, t.endpointId],
      foreignColumns: [meetingEndpoints.organizationId, meetingEndpoints.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.endpointId, t.connectionId],
      foreignColumns: [
        meetingConnections.organizationId,
        meetingConnections.endpointId,
        meetingConnections.id,
      ],
    }),
    index("meeting_track_connection_idx").on(t.connectionId),
    foreignKey({
      name: "meeting_track_source_fk",
      columns: [t.organizationId, t.sourceTrackId],
      foreignColumns: [t.organizationId, t.id],
    }),
    index("meeting_track_endpoint_idx").on(t.endpointId),
    index("meeting_track_source_idx").on(t.sourceTrackId),
  ],
);

export const meetingDemands = pgTable(
  "meeting_demands",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    receiverEndpointId: uuid("receiver_endpoint_id").notNull(),
    sourceEndpointId: uuid("source_endpoint_id").notNull(),
    kind: text("kind").$type<MeetingTrackKind>().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.receiverEndpointId],
      foreignColumns: [meetingEndpoints.organizationId, meetingEndpoints.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.sourceEndpointId],
      foreignColumns: [meetingEndpoints.organizationId, meetingEndpoints.id],
    }),
    unique("meeting_demand_unique").on(t.receiverEndpointId, t.sourceEndpointId, t.kind),
    // Deleting an endpoint checks the demands for its media; the key above leads with the receiver.
    index("meeting_demand_source_idx").on(t.sourceEndpointId),
  ],
);
