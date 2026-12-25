import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { permissionLevel } from "../../core/permissions/level";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const accessRequests = pgTable(
  "access_requests",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    resourceEntityId: uuid("resource_entity_id").notNull(),
    requesterActorEntityId: uuid("requester_actor_entity_id").notNull(),
    level: permissionLevel("level").notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<"pending" | "approved" | "denied">().default("pending").notNull(),
    decidedByActorEntityId: uuid("decided_by_actor_entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    unique("access_requests_organization_id_unique").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.resourceEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.requesterActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      columns: [table.organizationId, table.decidedByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    uniqueIndex("access_requests_pending_unique")
      .on(table.organizationId, table.resourceEntityId, table.requesterActorEntityId)
      .where(sql`${table.status} = 'pending'`),
    index("access_requests_resource_idx").on(table.organizationId, table.resourceEntityId),
  ],
);
