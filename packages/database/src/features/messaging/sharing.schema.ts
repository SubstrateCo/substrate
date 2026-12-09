import type { SharingEventAction } from "@substrate/contracts/messaging/sharing";

import { user } from "../../core/authentication/schema";
import { organizationConnections } from "../../core/connections/schema";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { messagingConversations } from "./schema";
import { sql } from "drizzle-orm";
import { foreignKey, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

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
    action: text("action").$type<SharingEventAction>().notNull(),
    targetOrganizationId: text("target_organization_id").references(() => organization.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("messaging_sharing_event_conversation_idx").on(t.conversationId, t.createdAt),
    // Deleting an organization checks the events that name it, on either side.
    index("messaging_sharing_event_organization_idx").on(t.organizationId),
    index("messaging_sharing_event_target_idx").on(t.targetOrganizationId),
  ],
);
