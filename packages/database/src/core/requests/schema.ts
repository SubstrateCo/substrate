import type { JsonValue } from "@substrate/contracts/json";

import { actors } from "../actors/schema";
import { entities } from "../entities/schema";
import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * The request ledger: one row for each write that a retry with the same request ID must not
 * repeat. An agent tool call records under its tool name and stores its result; a domain write
 * records under an operation from `requestOperations` and stores the record it wrote. One agent
 * call has one row: the tool layer owns it (`core/requests/once.ts`).
 */
export const idempotentRequests = pgTable(
  "idempotent_requests",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    actorEntityId: uuid("actor_entity_id").notNull(),
    /** A domain operation from `requestOperations`, or the name of an agent tool. */
    operation: text("operation").notNull(),
    requestId: uuid("request_id").notNull(),
    /** Hex SHA-256 of the canonical JSON of the request's input. */
    fingerprint: text("fingerprint").notNull(),
    entityId: uuid("entity_id"),
    /** A tool call's output, or the proposal the call waits on. Null for a domain write. */
    result: jsonb("result").$type<JsonValue>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.actorEntityId, t.operation, t.requestId] }),
    uniqueIndex("idempotent_publication_message_unique")
      .on(t.organizationId, t.operation, t.requestId)
      .where(sql`${t.operation} = 'publish_contact_interaction'`),
    foreignKey({
      name: "idempotent_request_actor_fk",
      columns: [t.organizationId, t.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      name: "idempotent_request_entity_fk",
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }),
    // Hard-deleting an entity (channel delete, actor rollback) checks this FK without scanning the ledger.
    index("idempotent_request_entity_idx")
      .on(t.organizationId, t.entityId)
      .where(sql`${t.entityId} IS NOT NULL`),
    // Retention deletes the oldest rows. Rows arrive in time order, so a BRIN index finds them at
    // almost no write cost; a btree would add an entry to every ledger insert.
    index("idempotent_request_created_brin").using("brin", t.createdAt),
  ],
);
