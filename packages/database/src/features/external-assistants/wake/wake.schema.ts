import type {
  WakeChannelEndedReason,
  WakeDeliveryKind,
  WakeDeliveryStatus,
} from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { idColumn } from "../../../core/ids";
import { externalInboxItems } from "../inbox/inbox.schema";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Where the server sends an assistant's wakes. `secret_ciphertext` holds the credential the server
 * sends (a webhook's sender key; an MCP event subscription's signing secret), encrypted by the
 * server before it reaches the database. The database never sees the key that decrypts it.
 */
export const externalWakeChannels = pgTable(
  "external_wake_channels",
  {
    id: idColumn(),
    assistantId: uuid("assistant_id")
      .notNull()
      .references(() => externalAssistants.id, { onDelete: "cascade" }),
    kind: text("kind").$type<WakeDeliveryKind>().notNull(),
    url: text("url").notNull(),
    secretCiphertext: text("secret_ciphertext").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when the server stopped sending here; the row stays so the owner sees why. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedReason: text("ended_reason").$type<WakeChannelEndedReason>(),
    /** The first time the receiver accepted a wake. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    lastStatus: text("last_status").$type<WakeDeliveryStatus>(),
    /** Refusals in a row; a sent wake resets it. */
    refusals: integer("refusals").notNull().default(0),
    /**
     * MCP event subscriptions only: the end of the lifetime the server granted. The client renews
     * it before then; past it, nothing is sent. Null for a webhook, which lasts until replaced.
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [
    // The live channels of the assistants an inbox write reaches (one probe per new item, in the
    // insert), the settings list's status, and the owner's replace and remove. It also serves the
    // assistant foreign key.
    index("external_wake_channels_assistant_idx").on(table.assistantId),
    // One webhook per assistant, which also arbitrates two saves at once. MCP event channels are
    // not limited: a client may subscribe more than once.
    uniqueIndex("external_wake_channels_webhook_unique")
      .on(table.assistantId)
      .where(sql`${table.kind} = 'webhook'`),
    check("external_wake_channels_url_check", sql`length(${table.url}) BETWEEN 1 AND 2048`),
    check(
      "external_wake_channels_secret_check",
      sql`length(${table.secretCiphertext}) BETWEEN 1 AND 4096`,
    ),
    check(
      "external_wake_channels_ended_check",
      sql`(${table.endedAt} IS NULL) = (${table.endedReason} IS NULL)`,
    ),
  ],
);

/**
 * A wake waiting to be sent: one per channel and inbox item. A row lives only until its wake is
 * sent, skipped or given up, so the table holds the queue, not a history.
 */
export const externalWakeDeliveries = pgTable(
  "external_wake_deliveries",
  {
    id: idColumn(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => externalWakeChannels.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => externalInboxItems.id, { onDelete: "cascade" }),
    /** When the worker should next try. A claim moves it 5 minutes on, as a lease. */
    dueAt: timestamp("due_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One waiting wake per channel and item: an item that collects more events while its wake
    // waits adds nothing. It also serves the channel foreign key.
    unique("external_wake_deliveries_channel_item_unique").on(table.channelId, table.itemId),
    // The worker's claim and its next due time.
    index("external_wake_deliveries_due_idx").on(table.dueAt),
  ],
);
