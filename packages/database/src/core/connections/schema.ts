import { user } from "../authentication/schema";
import { idColumn } from "../ids";
import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

export const organizationConnections = pgTable(
  "organization_connections",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    partnerOrganizationId: text("partner_organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Personal legacy shares do not establish organization-wide approval.
    approval: text("approval").$type<"active" | "limited">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    approvedBy: text("approved_by").references(() => user.id),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    version: integer("version").default(0).notNull(),
  },
  (t) => [
    unique("organization_connection_pair_unique").on(t.organizationId, t.partnerOrganizationId),
    check(
      "organization_connection_order",
      sql`${t.organizationId} COLLATE "C" < ${t.partnerOrganizationId} COLLATE "C"`,
    ),
    index("organization_connection_partner_idx").on(t.partnerOrganizationId),
  ],
);

export const connectionInvitations = pgTable(
  "connection_invitations",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id),
    email: text("email").notNull(),
    targetOrganizationId: text("target_organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    recipientUserId: text("recipient_user_id").references(() => user.id),
    status: text("status")
      .$type<"pending" | "accepted" | "declined" | "revoked">()
      .default("pending")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveryAttempts: integer("delivery_attempts").default(0).notNull(),
    nextDeliveryAt: timestamp("next_delivery_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("connection_invitation_sender_idx").on(t.organizationId, t.createdAt),
    index("connection_invitation_email_idx").on(t.email),
    index("connection_invitation_target_idx").on(t.targetOrganizationId, t.status),
    index("connection_invitation_delivery_idx")
      .on(t.nextDeliveryAt)
      .where(sql`${t.status} = 'pending' AND ${t.deliveredAt} IS NULL`),
  ],
);
