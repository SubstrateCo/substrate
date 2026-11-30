import type { RecordActivityInput } from "@substrate/contracts/activity";

import { actors } from "../../core/actors/schema";
import { entities, entityType } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const recordActivityEvents = pgTable(
  "record_activity_events",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull(),
    entityType: entityType("entity_type").$type<"account" | "contact" | "deal">().notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    action: text("action").$type<RecordActivityInput["action"]>().notNull(),
    changedFields: jsonb("changed_fields")
      .$type<NonNullable<RecordActivityInput["changedFields"]>>()
      .default([])
      .notNull(),
    relatedEntityId: uuid("related_entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "record_activity_entity_fk",
      columns: [t.organizationId, t.entityId, t.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }),
    foreignKey({
      name: "record_activity_actor_fk",
      columns: [t.organizationId, t.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      name: "record_activity_related_fk",
      columns: [t.organizationId, t.relatedEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }),
    index("record_activity_page_idx").on(t.organizationId, t.entityId, t.createdAt, t.id),
  ],
);
