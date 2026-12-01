import type { SharingInvitationStatus } from "@substrate/contracts/messaging/sharing";

import { user } from "../../core/authentication/schema";
import { organizationConnections } from "../../core/connections/schema";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { messagingConversations } from "./schema";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const messagingConnections = pgTable(
  "messaging_connections",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => messagingConversations.id, { onDelete: "cascade" }),
    hostOrganizationId: text("host_organization_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    connectionOrganizationId: text("connection_organization_id")
      .notNull()
      .generatedAlwaysAs(sql`least(host_organization_id COLLATE "C", organization_id COLLATE "C")`),
    connectionPartnerOrganizationId: text("connection_partner_organization_id")
      .notNull()
      .generatedAlwaysAs(
        sql`greatest(host_organization_id COLLATE "C", organization_id COLLATE "C")`,
      ),
    approvedBy: text("approved_by")
      .notNull()
      .references(() => user.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }).defaultNow().notNull(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.hostOrganizationId, t.conversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.connectionOrganizationId, t.connectionPartnerOrganizationId],
      foreignColumns: [
        organizationConnections.organizationId,
        organizationConnections.partnerOrganizationId,
      ],
    }).onDelete("cascade"),
    primaryKey({ columns: [t.conversationId, t.organizationId] }),
    index("messaging_connection_organization_idx").on(t.organizationId),
  ],
);

export const messagingInvitations = pgTable(
  "messaging_invitations",
  {
    id: idColumn(),
    conversationId: uuid("conversation_id").notNull(),
    hostOrganizationId: text("host_organization_id").notNull(),
    senderOrganizationId: text("sender_organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id),
    email: text("email").notNull(),
    purpose: text("purpose").$type<"organization" | "person">().notNull(),
    delivery: text("delivery").$type<"email" | "in-app">().default("email").notNull(),
    targetOrganizationId: text("target_organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    recipientUserId: text("recipient_user_id").references(() => user.id),
    status: text("status").$type<SharingInvitationStatus>().default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveryAttempts: integer("delivery_attempts").default(0).notNull(),
    nextDeliveryAt: timestamp("next_delivery_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.hostOrganizationId, t.conversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("cascade"),
    index("messaging_invitation_email_idx").on(t.email),
    index("messaging_invitation_conversation_idx").on(t.conversationId),
    index("messaging_invitation_sender_idx").on(t.senderOrganizationId, t.createdAt),
    index("messaging_invitation_target_idx").on(t.targetOrganizationId, t.status),
    index("messaging_invitation_recipient_idx").on(t.recipientUserId, t.status),
    index("messaging_invitation_delivery_idx")
      .on(t.nextDeliveryAt)
      .where(sql`${t.status} = 'pending' AND ${t.deliveredAt} IS NULL`),
  ],
);

export const messagingSharingEvents = pgTable(
  "messaging_sharing_events",
  {
    id: idColumn(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => messagingConversations.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    action: text("action")
      .$type<
        | "invited"
        | "approval-requested"
        | "accepted"
        | "revoked"
        | "declined"
        | "disconnected"
        | "removed"
      >()
      .notNull(),
    targetOrganizationId: text("target_organization_id").references(() => organization.id),
    invitationId: uuid("invitation_id").references(() => messagingInvitations.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("messaging_sharing_event_conversation_idx").on(t.conversationId, t.createdAt),
    index("messaging_sharing_event_invitation_idx").on(t.invitationId),
  ],
);
