import type {
  InboxReason,
  InboxSourceRef,
  WakeDeliveryKind,
  WakeDeliveryStatus,
} from "@substrate/contracts/external-assistants";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { externalInboxItems } from "../inbox/inbox.schema";
import { channelOutcome } from "./channels";
import { externalWakeChannels, externalWakeDeliveries } from "./wake.schema";
import { and, eq, isNull, sql } from "drizzle-orm";

/** Attempts of one wake before the worker gives up on it; the item still waits in the inbox. */
export const wakeAttemptLimit = 5;

/** How long a failed wake waits before its next attempt; null after the last attempt. */
export const wakeRetryDelayMs = (attempt: number) =>
  attempt < wakeAttemptLimit ? 2 ** attempt * 30_000 : null;

export type ClaimedWake = {
  id: string;
  channelId: string;
  itemId: string;
  /** Exact PostgreSQL timestamp; a retry replaces this lease without advancing attempts. */
  leaseUntil: string;
  /** This attempt's number, from 1. */
  attempt: number;
};

function currentClaim(claimed: ClaimedWake) {
  const delivery = externalWakeDeliveries;
  return and(
    eq(delivery.id, claimed.id),
    eq(delivery.attempts, claimed.attempt),
    sql`${delivery.dueAt} = ${claimed.leaseUntil}::timestamptz AND ${delivery.dueAt} > now()`,
  );
}

/**
 * Claims due wakes for one attempt each: one statement. A claim moves the row 5 minutes on, so a
 * crashed attempt is tried again then, as a Web Push claim is.
 */
export async function claimWakes(db: DatabaseExecutor, limit = 20) {
  const delivery = externalWakeDeliveries;
  const rows = await db.execute<ClaimedWake | { id: null; delay: number | null }>(sql`
    WITH candidate AS (
      SELECT ${delivery.id} AS id FROM ${delivery}
      WHERE ${delivery.dueAt} <= now()
      ORDER BY ${delivery.dueAt}
      FOR UPDATE SKIP LOCKED LIMIT ${limit}
    ), claimed AS (
      UPDATE ${delivery}
      SET attempts = ${delivery.attempts} + 1, due_at = now() + interval '5 minutes'
      FROM candidate WHERE ${delivery.id} = candidate.id
      RETURNING ${delivery.id} AS id, ${delivery.channelId} AS "channelId",
        ${delivery.itemId} AS "itemId", ${delivery.attempts} AS attempt,
        ${delivery.dueAt}::text AS "leaseUntil"
    )
    SELECT *, NULL::int AS delay FROM claimed
    UNION ALL
    SELECT NULL, NULL, NULL, NULL, NULL,
      (SELECT ceil(extract(epoch FROM (due_at - now())) * 1000)::int
       FROM ${delivery} WHERE due_at > now() ORDER BY due_at LIMIT 1)
    WHERE NOT EXISTS (SELECT FROM claimed)
  `);
  const first = rows[0];
  return {
    claimed: rows.filter((row): row is ClaimedWake => row.id !== null),
    delay: first?.id === null ? first.delay : null,
  };
}

/** What the worker sends for a claimed wake. The secret is sealed; only the server opens it. */
export interface WakeToSend {
  kind: WakeDeliveryKind;
  url: string;
  secretCiphertext: string;
  assistantId: string;
  item: {
    id: string;
    reason: InboxReason;
    sourceRef: InboxSourceRef;
    createdAt: Date;
    revision?: number;
  };
}

/**
 * Checks a claimed wake at send time, in one read: the channel is live, the assistant is on and
 * not removed, and the item still waits unhandled. Null when the wake is no longer needed. An MCP
 * event subscription past its granted lifetime is ended here, in a second statement only then.
 */
export async function loadWake(
  db: DatabaseExecutor,
  claimed: ClaimedWake,
): Promise<WakeToSend | null> {
  const [row] = await db
    .select({
      kind: externalWakeChannels.kind,
      url: externalWakeChannels.url,
      secretCiphertext: externalWakeChannels.secretCiphertext,
      assistantId: userAgents.id,
      itemId: externalInboxItems.id,
      revision: externalInboxItems.revision,
      reason: externalInboxItems.reason,
      sourceRef: sql<InboxSourceRef>`jsonb_strip_nulls(jsonb_build_object(
        'conversationId', ${externalInboxItems.sourceRef}->'conversationId',
        'threadId', ${externalInboxItems.sourceRef}->'threadId',
        'messageId', ${externalInboxItems.sourceRef}->'messageId',
        'entityId', ${externalInboxItems.sourceRef}->'entityId'))`,
      createdAt: externalInboxItems.createdAt,
      expired: sql<boolean>`coalesce(${externalWakeChannels.expiresAt} <= now(), false)`,
    })
    .from(externalWakeChannels)
    .innerJoin(
      externalWakeDeliveries,
      and(
        currentClaim(claimed),
        eq(externalWakeDeliveries.channelId, externalWakeChannels.id),
        eq(externalWakeDeliveries.itemId, claimed.itemId),
      ),
    )
    .innerJoin(
      userAgents,
      and(
        eq(userAgents.id, externalWakeChannels.assistantId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
      ),
    )
    .innerJoin(
      externalInboxItems,
      and(
        eq(externalInboxItems.id, claimed.itemId),
        eq(externalInboxItems.assistantId, userAgents.id),
        eq(externalInboxItems.state, "unhandled"),
      ),
    )
    .where(
      and(eq(externalWakeChannels.id, claimed.channelId), isNull(externalWakeChannels.endedAt)),
    );
  if (!row) return null;
  const { itemId, reason, sourceRef, createdAt, expired, revision, ...channel } = row;
  if (expired) {
    await db
      .update(externalWakeChannels)
      .set({ endedAt: sql`now()`, endedReason: "expired" })
      .where(
        and(
          eq(externalWakeChannels.id, claimed.channelId),
          isNull(externalWakeChannels.endedAt),
          sql`${externalWakeChannels.expiresAt} <= now()`,
        ),
      );
    return null;
  }
  const item: WakeToSend["item"] = { id: itemId, reason, sourceRef, createdAt };
  if (reason === "subscription") item.revision = revision;
  return { ...channel, item };
}

/**
 * How an attempt ended. skipped: the wake was no longer needed. retry: the receiver failed or
 * could not be reached; the wake is tried again after its backoff, and counts as `failed` after
 * the last attempt. The others are the channel's statuses.
 */
export type WakeOutcome = Exclude<WakeDeliveryStatus, "failed"> | "retry" | "skipped";

/**
 * Ends a claimed attempt in one statement: a retry moves the row to its next due time; any other
 * outcome deletes it and records the outcome on the channel (`channelOutcome`). Guarded by the
 * attempt, so a stale attempt changes nothing. Returns the owner hint to publish when the
 * settings change: the first sent wake, a new status, or an ended channel. Most sent wakes
 * change nothing the settings show, and hint no one.
 */
export async function finishWake(
  db: DatabaseExecutor,
  claimed: ClaimedWake,
  outcome: WakeOutcome,
  subscriptionRevision?: number,
): Promise<RealtimeHint | null> {
  const delivery = externalWakeDeliveries;
  const guarded = currentClaim(claimed);
  const delay = outcome === "retry" ? wakeRetryDelayMs(claimed.attempt) : null;
  if (delay !== null) {
    await db
      .update(delivery)
      .set({ dueAt: sql`now() + ${`${delay} milliseconds`}::interval` })
      .where(guarded);
    return null;
  }
  if (outcome === "skipped") {
    await db.delete(delivery).where(guarded);
    return null;
  }
  const status: WakeDeliveryStatus = outcome === "retry" ? "failed" : outcome;
  const channel = externalWakeChannels;
  const set = channelOutcome(status);
  // An append can coalesce into the leased wake while HTTP is in flight. Serialize a successful
  // subscription finish with appends on the item, in the same item -> delivery order as enqueue.
  // UPDATE sees a concurrent winner's revision after waiting; a snapshot read could miss it.
  const finish =
    status === "sent" && subscriptionRevision !== undefined
      ? sql`checked AS (
          UPDATE ${externalInboxItems} SET revision = revision
          WHERE id = ${claimed.itemId} AND state = 'unhandled'
            AND EXISTS (SELECT FROM ${delivery} WHERE ${guarded})
          RETURNING revision
        ), finished AS (
          DELETE FROM ${delivery} USING (SELECT max(revision) AS current_revision FROM checked) item
          WHERE ${guarded}
          RETURNING channel_id, item_id, item.current_revision
        ), requeued AS (
          INSERT INTO ${delivery} (channel_id, item_id)
          SELECT channel_id, item_id FROM finished WHERE current_revision <> ${subscriptionRevision}
        )`
      : sql`finished AS (DELETE FROM ${delivery} WHERE ${guarded} RETURNING channel_id)`;
  const [row] = await db.execute<{ userId: string; changed: boolean }>(sql`
    WITH ${finish}
    UPDATE ${channel} SET
      last_status = ${set.lastStatus},
      last_delivery_at = ${set.lastDeliveryAt},
      verified_at = ${set.verifiedAt},
      refusals = ${set.refusals},
      ended_reason = ${set.endedReason},
      ended_at = ${set.endedAt}
    FROM finished WHERE ${channel.id} = finished.channel_id
    RETURNING
      (SELECT ${userAgents.userId} FROM ${userAgents}
        WHERE ${userAgents.id} = ${channel.assistantId}) AS "userId",
      (old.last_status IS DISTINCT FROM new.last_status
        OR old.verified_at IS DISTINCT FROM new.verified_at
        OR old.ended_at IS DISTINCT FROM new.ended_at) AS changed
  `);
  return row?.changed ? { audience: realtimeKeys.user(row.userId), domain: "agents" } : null;
}
