import type { MeetingRingState } from "@substrate/contracts/meetings";

import { actors } from "../../../core/actors/schema";
import { idColumn } from "../../../core/ids";
import { meetingCalls, meetingEndpoints } from "../schema";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const meetingRings = pgTable(
  "meeting_rings",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    callId: uuid("call_id").notNull(),
    callerEndpointId: uuid("caller_endpoint_id").notNull(),
    callerOrganizationId: text("caller_organization_id").notNull(),
    callerActorEntityId: uuid("caller_actor_entity_id").notNull(),
    targetOrganizationId: text("target_organization_id").notNull(),
    targetActorEntityId: uuid("target_actor_entity_id").notNull(),
    state: text("state").$type<MeetingRingState>().default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.callId],
      foreignColumns: [meetingCalls.organizationId, meetingCalls.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.callerEndpointId],
      foreignColumns: [meetingEndpoints.organizationId, meetingEndpoints.id],
    }),
    foreignKey({
      columns: [t.callerOrganizationId, t.callerActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      columns: [t.targetOrganizationId, t.targetActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    uniqueIndex("meeting_ring_pending_unique")
      .on(t.callId, t.callerActorEntityId, t.targetActorEntityId)
      .where(sql`${t.state} = 'pending'`),
    index("meeting_ring_target_idx").on(t.targetOrganizationId, t.targetActorEntityId, t.state),
    index("meeting_ring_call_idx").on(t.callId),
    // Deleting an endpoint or an actor checks the rings it placed.
    index("meeting_ring_caller_endpoint_idx").on(t.callerEndpointId),
    index("meeting_ring_caller_idx").on(t.callerOrganizationId, t.callerActorEntityId),
  ],
);
