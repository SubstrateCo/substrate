import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { idColumn } from "../../../core/ids";
import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/** An assistant's API keys, by hash. The key itself is never stored. */
export const externalAssistantCredentials = pgTable(
  "external_assistant_credentials",
  {
    id: idColumn(),
    assistantId: uuid("assistant_id")
      .notNull()
      .references(() => externalAssistants.id, { onDelete: "cascade" }),
    /** SHA-256 of the whole key, as hex. */
    keyHash: text("key_hash").notNull(),
    /** The first characters after the key's prefix, to tell keys apart. */
    keyPrefix: text("key_prefix").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (table) => [
    // Each authenticated call finds its key by hash.
    unique("external_assistant_credentials_key_hash_unique").on(table.keyHash),
    // One live key per assistant. It also serves the reads and revokes of an assistant's live key.
    uniqueIndex("external_assistant_credentials_live_unique")
      .on(table.assistantId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);
