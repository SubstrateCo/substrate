import {
  interactionKinds,
  interactionOrigins,
  interactionParticipantRoles,
} from "@substrate/contracts/context/interactions";

import { actors } from "../../actors/schema";
import { entities } from "../../entities/schema";
import { entityType } from "../../entities/type";
import { contacts } from "../schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const contactInteractionKind = pgEnum("contact_interaction_kind", interactionKinds);
export const contactInteractionOrigin = pgEnum("contact_interaction_origin", interactionOrigins);
export const interactionParticipantRole = pgEnum(
  "interaction_participant_role",
  interactionParticipantRoles,
);

export function contactInteractionColumns() {
  return {
    entityId: uuid("entity_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    // Check the type as text so enum expansion and table creation can share a migration transaction.
    entityType: entityType("entity_type").notNull(),
    kind: contactInteractionKind("kind").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    summary: text("summary").notNull(),
    origin: contactInteractionOrigin("origin").notNull(),
    /**
     * Names the outside occurrence this interaction records, such as one meeting. Each member
     * has at most one interaction for each key; members in the same meeting each have their own.
     */
    sourceKey: text("source_key"),
    createdByActorEntityId: uuid("created_by_actor_entity_id").notNull(),
  };
}

export const contactInteractions = pgTable(
  "contact_interactions",
  contactInteractionColumns(),
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.createdByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check(
      "contact_interactions_type_check",
      sql`${table.entityType}::text = 'contact_interaction'`,
    ),
    check("contact_interactions_summary_check", sql`length(trim(${table.summary})) > 0`),
    check(
      "contact_interactions_time_check",
      sql`${table.endedAt} IS NULL OR ${table.endedAt} >= ${table.occurredAt}`,
    ),
    index("contact_interactions_org_timeline_idx").on(
      table.organizationId,
      table.occurredAt.desc(),
      table.entityId.desc(),
    ),
    unique("contact_interactions_org_entity_unique").on(table.organizationId, table.entityId),
    uniqueIndex("contact_interactions_org_actor_source_unique")
      .on(table.organizationId, table.createdByActorEntityId, table.sourceKey)
      .where(sql`${table.sourceKey} IS NOT NULL`),
    check(
      "contact_interactions_source_key_check",
      sql`${table.sourceKey} IS NULL OR length(${table.sourceKey}) BETWEEN 1 AND 2000`,
    ),
  ],
);

export function interactionParticipantColumns() {
  return {
    organizationId: text("organization_id").notNull(),
    interactionEntityId: uuid("interaction_entity_id").notNull(),
    contactEntityId: uuid("contact_entity_id").notNull(),
    role: interactionParticipantRole("role").default("participant").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  };
}

/**
 * The contacts an interaction was with. `occurred_at` copies the interaction's, so a contact's
 * timeline reads this table alone; the interaction's writer keeps them equal.
 */
export const interactionParticipants = pgTable(
  "interaction_participants",
  interactionParticipantColumns(),
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.interactionEntityId, table.contactEntityId],
    }),
    foreignKey({
      name: "interaction_participants_interaction_fk",
      columns: [table.organizationId, table.interactionEntityId],
      foreignColumns: [contactInteractions.organizationId, contactInteractions.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.contactEntityId],
      foreignColumns: [contacts.organizationId, contacts.entityId],
    }).onDelete("cascade"),
    index("interaction_participants_timeline_idx").on(
      table.organizationId,
      table.contactEntityId,
      table.occurredAt.desc(),
      table.interactionEntityId.desc(),
    ),
  ],
);
