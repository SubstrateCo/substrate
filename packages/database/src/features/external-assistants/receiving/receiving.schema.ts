import type { SignalEndedReason } from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { idColumn } from "../../../core/ids";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * An assistant's signal URLs, by token hash. The token itself is never stored. An ended URL stays
 * for 30 days, so a late check gets 410 with the reason; after that it reads as unknown (404).
 */
export const externalSignalUrls = pgTable(
  "external_signal_urls",
  {
    id: idColumn(),
    assistantId: uuid("assistant_id")
      .notNull()
      .references(() => externalAssistants.id, { onDelete: "cascade" }),
    /** SHA-256 of the token, as hex. */
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedReason: text("ended_reason").$type<SignalEndedReason>(),
  },
  (table) => [
    // Each signal check finds its URL by token hash.
    unique("external_signal_urls_token_hash_unique").on(table.tokenHash),
    // One live URL per assistant; it arbitrates concurrent configure calls. It also serves ending
    // the live URL (new URL, key replaced, assistant removed).
    uniqueIndex("external_signal_urls_live_unique")
      .on(table.assistantId)
      .where(sql`${table.endedAt} IS NULL`),
    // The status of an assistant's URLs (settings list, get_overview, configure_receiving), which
    // also reads ended ones, and the purge of an assistant's old ended URLs. It also serves the
    // assistant foreign key when an assistant is deleted.
    index("external_signal_urls_assistant_idx").on(table.assistantId, table.endedAt),
    // An ended URL always has its reason, which its 410 answer shows.
    check(
      "external_signal_urls_ended_check",
      sql`(${table.endedAt} IS NULL) = (${table.endedReason} IS NULL)`,
    ),
  ],
);
