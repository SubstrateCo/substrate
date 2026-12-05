import { actors, actorType } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/**
 * An agent that joins every discussion of the records in an access container, such as each task
 * discussion in a project. The agent's owner adds and removes it.
 */
export const discussionAgentDefaults = pgTable(
  "discussion_agent_defaults",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    containerEntityId: uuid("container_entity_id").notNull(),
    agentActorEntityId: uuid("agent_actor_entity_id").notNull(),
    agentActorType: actorType("agent_actor_type").default("agent").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // The container is a root: it is its own access container.
    foreignKey({
      name: "discussion_agent_defaults_container_fk",
      columns: [t.organizationId, t.containerEntityId, t.containerEntityId],
      foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "discussion_agent_defaults_agent_fk",
      columns: [t.organizationId, t.agentActorEntityId, t.agentActorType],
      foreignColumns: [actors.organizationId, actors.entityId, actors.type],
    }).onDelete("cascade"),
    check("discussion_agent_defaults_agent_check", sql`${t.agentActorType} = 'agent'`),
    unique("discussion_agent_defaults_unique").on(
      t.organizationId,
      t.containerEntityId,
      t.agentActorEntityId,
    ),
  ],
);
