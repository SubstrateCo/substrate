import { actors } from "../../../core/actors/schema";
import { idColumn } from "../../../core/ids";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * A section a person made in their own conversation sidebar. Only its owner sees it. A
 * conversation goes into a section through the owner's participant row
 * (`messaging_participants.sidebar_section_id`); without one, it stays in a built-in section.
 */
export const messagingSidebarSections = pgTable(
  "messaging_sidebar_sections",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "messaging_sidebar_sections_actor_fk",
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
    // Lets a participant row reference only a section of its own actor.
    unique("messaging_sidebar_sections_owner_unique").on(
      table.organizationId,
      table.actorEntityId,
      table.id,
    ),
    uniqueIndex("messaging_sidebar_sections_name_unique").on(
      table.organizationId,
      table.actorEntityId,
      sql`lower(${table.name})`,
    ),
    check(
      "messaging_sidebar_sections_name_check",
      sql`length(trim(${table.name})) BETWEEN 1 AND 80 AND ${table.name} = trim(${table.name})`,
    ),
    check("messaging_sidebar_sections_position_check", sql`${table.position} >= 0`),
  ],
);
