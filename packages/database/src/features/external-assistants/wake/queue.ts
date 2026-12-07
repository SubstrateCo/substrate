import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { externalWakeChannels, externalWakeDeliveries } from "./wake.schema";
import { sql, type SQL } from "drizzle-orm";

/**
 * The tail of an inbox write: queues a wake on every live channel of the assistants of `items`, a
 * CTE of `(id, assistant_id)` rows the same statement wrote. It adds no statement: an item whose
 * assistant has no live channel costs one probe of `external_wake_channels_assistant_idx` in the
 * same statement and writes nothing. A wake still waiting for the item adds nothing either, so an
 * item that collects more events coalesces into its waiting wake.
 *
 * Returns a data-modifying CTE body that yields `queued` rows; `wakesQueued` reads them.
 */
export function queueWakesFor(items: SQL): SQL {
  return sql`INSERT INTO ${externalWakeDeliveries} (channel_id, item_id)
    SELECT wake_channel.id, written_item.id
    FROM ${items} written_item
    JOIN ${externalWakeChannels} wake_channel
      ON wake_channel.assistant_id = written_item.assistant_id AND wake_channel.ended_at IS NULL
      -- An MCP event subscription past its lifetime gets nothing more.
      AND (wake_channel.expires_at IS NULL OR wake_channel.expires_at > now())
    ON CONFLICT (channel_id, item_id) DO NOTHING
    RETURNING 1 AS queued`;
}

/** Tells the commit to start the wake worker when the statement queued a wake. */
export function wakesQueued(db: DatabaseExecutor, queued: number) {
  if (queued > 0) effectsFor(db).wakes();
}
