import type {
  InboxReason,
  InboxSourceRef,
  InboxState,
} from "@substrate/contracts/external-assistants";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { idColumn } from "../../../core/ids";
import { organization } from "../../../core/organizations/schema";
import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/**
 * An external assistant's work queue: one item per cause, which the assistant reads over MCP.
 * Items hold references only; the assistant reads content through its own access.
 */
export const externalInboxItems = pgTable(
  "external_inbox_items",
  {
    /** UUIDv7, so the ID orders items by creation. */
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // external_assistants has no unique(organization_id, id) for a composite key.
    assistantId: uuid("assistant_id")
      .notNull()
      .references(() => userAgents.id, { onDelete: "cascade" }),
    reason: text("reason").$type<InboxReason>().notNull(),
    sourceRef: jsonb("source_ref").$type<InboxSourceRef>().notNull(),
    /** The cause, such as `message:<messageId>`: one item per assistant and cause. */
    dedupeKey: text("dedupe_key").notNull(),
    state: text("state").$type<InboxState>().notNull().default("unhandled"),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    handledAt: timestamp("handled_at", { withTimezone: true }),
  },
  (table) => [
    // It also serves the assistant foreign key when an assistant is deleted.
    unique("external_inbox_items_dedupe_unique").on(table.assistantId, table.dedupeKey),
    // An agent's request names its item with the agent: the item must be that agent's.
    unique("external_inbox_items_assistant_item_unique").on(table.id, table.assistantId),
    // The inbox list (by state, paged by ID) and the newest item of an assistant.
    index("external_inbox_items_assistant_idx").on(table.assistantId, table.id),
  ],
);
