import { actors } from "../../../core/actors/schema";
import { messagingMessages } from "../schema";
import { boolean, foreignKey, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

/**
 * A person's explicit choice to follow or unfollow a thread. Without a row, following is derived
 * from the thread's content (`threadFollowed` in `following.ts`).
 */
export const messagingThreadFollowers = pgTable(
  "messaging_thread_followers",
  {
    conversationId: uuid("conversation_id").notNull(),
    threadId: uuid("thread_id").notNull(),
    organizationId: text("organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    following: boolean("following").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.actorEntityId] }),
    foreignKey({
      name: "messaging_thread_followers_thread_fk",
      columns: [table.conversationId, table.threadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "messaging_thread_followers_actor_fk",
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
  ],
);
