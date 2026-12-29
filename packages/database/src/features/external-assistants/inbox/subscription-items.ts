import { subscriptionLimits } from "@substrate/contracts/agent-work";
import type { InboxSourceRef } from "@substrate/contracts/external-assistants";

import type { DatabaseExecutor } from "../../../core/executor";
import type { SubscriptionRow } from "../../agent-work/subscriptions/subscriptions";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import { queueWakesFor, wakesQueued } from "../wake/queue";
import { externalInboxItems } from "./inbox.schema";
import { sql, type SQL } from "drizzle-orm";

/** An external agent's subscription with the events it matched, by ID. */
export type InboxSubscriptionMatch = {
  subscription: Pick<
    SubscriptionRow,
    "id" | "organizationId" | "userAgentId" | "scope" | "scopeEntityId" | "scopeConversationId"
  > & { itemSequence: number };
  activityIds: string[];
  messageIds: string[];
};

/** The newest item's ID lists hold at most this many IDs each, as `InboxSourceRef` allows. */
const eventIdCap = subscriptionLimits.eventIds;
type EventIdKey = "activityIds" | "messageIds";

/**
 * One statement for all matches. For each subscription it appends the event IDs to its newest
 * item `subscription:<id>:<itemSequence>` while that item is unhandled and both ID lists stay
 * within the cap (a guarded update that bumps the revision). Otherwise it inserts item
 * `<itemSequence + 1>` with ON CONFLICT DO NOTHING, and moves the subscription's sequence there.
 * It also counts the matched events, and queues a wake for each new or grown item (a wake still
 * waiting for that item absorbs it). Returns each written subscription's current sequence.
 */
async function writeEvents(
  db: DatabaseExecutor,
  matches: readonly InboxSubscriptionMatch[],
  refresh = false,
) {
  const input = matches.map(({ subscription, activityIds, messageIds }) => {
    const source: InboxSourceRef = { subscriptionId: subscription.id };
    if (subscription.scope === "record" && subscription.scopeEntityId)
      source.entityId = subscription.scopeEntityId;
    if (subscription.scopeConversationId) source.conversationId = subscription.scopeConversationId;
    return {
      subscription_id: subscription.id,
      assistant_id: subscription.userAgentId,
      organization_id: subscription.organizationId,
      sequence: subscription.itemSequence,
      source,
      activity_ids: activityIds,
      message_ids: messageIds,
      events: activityIds.length + messageIds.length,
    };
  });
  const list = (key: EventIdKey, added: SQL, current: SQL) =>
    sql`CASE WHEN jsonb_array_length(${added}) > 0
      THEN jsonb_build_object(${key}::text, ${current} || ${added}) ELSE '{}'::jsonb END`;
  const fits = (key: EventIdKey, added: SQL) =>
    sql`jsonb_array_length(coalesce(item.source_ref -> ${key}::text, '[]'::jsonb)) + jsonb_array_length(${added}) <= ${eventIdCap}`;
  const activities = sql.raw("batch.activity_ids");
  const messages = sql.raw("batch.message_ids");
  const empty = sql.raw("'[]'::jsonb");
  const current = (key: EventIdKey) => sql`coalesce(item.source_ref -> ${key}::text, '[]'::jsonb)`;
  const sequence = refresh
    ? sql`(SELECT item_sequence FROM ${agentSubscriptions} WHERE id = matched.subscription_id)`
    : sql`matched.sequence`;
  const rows = await db.execute<{ id: string; item_sequence: number; queued: number }>(sql`
    WITH batch AS (
      SELECT subscription_id, assistant_id, organization_id, ${sequence} AS sequence,
        source, activity_ids, message_ids, events
      FROM jsonb_to_recordset(${JSON.stringify(input)}::jsonb) AS matched(
        subscription_id uuid, assistant_id uuid, organization_id text, sequence integer,
        source jsonb, activity_ids jsonb, message_ids jsonb, events integer)
    ),
    appended AS (
      UPDATE ${externalInboxItems} item
      SET source_ref = item.source_ref
          || ${list("activityIds", activities, current("activityIds"))}
          || ${list("messageIds", messages, current("messageIds"))},
        revision = item.revision + 1
      FROM batch
      WHERE item.assistant_id = batch.assistant_id
        AND item.dedupe_key = 'subscription:' || batch.subscription_id || ':' || batch.sequence
        AND item.state = 'unhandled'
        AND ${fits("activityIds", activities)}
        AND ${fits("messageIds", messages)}
      RETURNING batch.subscription_id, item.id, item.assistant_id
    ),
    started AS (
      INSERT INTO ${externalInboxItems} (organization_id, assistant_id, reason, source_ref, dedupe_key)
      SELECT batch.organization_id, batch.assistant_id, 'subscription',
        batch.source
          || ${list("activityIds", activities, empty)}
          || ${list("messageIds", messages, empty)},
        'subscription:' || batch.subscription_id || ':' || (batch.sequence + 1)
      FROM batch
      WHERE batch.subscription_id NOT IN (SELECT appended.subscription_id FROM appended)
      ON CONFLICT (assistant_id, dedupe_key) DO NOTHING
      RETURNING (source_ref ->> 'subscriptionId')::uuid AS subscription_id, id, assistant_id
    ),
    touched AS (
      SELECT appended.id, appended.assistant_id FROM appended
      UNION ALL
      SELECT started.id, started.assistant_id FROM started
    ),
    queued AS (${queueWakesFor(sql.raw("touched"))}),
    counted AS (
      UPDATE ${agentSubscriptions} counted_subscription
      SET events_matched = counted_subscription.events_matched + batch.events,
        last_event_at = now(),
        item_sequence = CASE WHEN counted_subscription.id IN (SELECT started.subscription_id FROM started)
          THEN greatest(counted_subscription.item_sequence, batch.sequence + 1)
          ELSE counted_subscription.item_sequence END
      FROM batch
      WHERE counted_subscription.id = batch.subscription_id
        AND (counted_subscription.id IN (SELECT appended.subscription_id FROM appended)
          OR counted_subscription.id IN (SELECT started.subscription_id FROM started))
      RETURNING counted_subscription.id, counted_subscription.item_sequence
    )
    SELECT id, item_sequence, (SELECT count(*) FROM queued)::int AS queued FROM counted
  `);
  const written = [...rows];
  wakesQueued(db, written[0]?.queued ?? 0);
  return new Map(written.map((row) => [row.id, row.item_sequence]));
}

/**
 * The inbox side of a subscription match: writes an external agent's matched events to its inbox
 * as `subscription` items. A subscription whose new item lost its key to a concurrent write tries
 * once more from the current sequence: a concurrent batch can advance several items.
 */
export async function deliverSubscriptionEventsToInbox(
  db: DatabaseExecutor,
  matches: readonly InboxSubscriptionMatch[],
) {
  let pending = matches;
  for (let offset = 0; pending.length; offset += eventIdCap) {
    const end = offset + eventIdCap;
    const batch = pending.map(({ subscription, activityIds, messageIds }) => ({
      subscription,
      activityIds: activityIds.slice(offset, end),
      messageIds: messageIds.slice(offset, end),
    }));
    const written = await writeEvents(db, batch);
    const raced = batch.filter((match) => !written.has(match.subscription.id));
    if (raced.length) {
      for (const [id, sequence] of await writeEvents(db, raced, true)) written.set(id, sequence);
    }
    const next: InboxSubscriptionMatch[] = [];
    for (const match of pending) {
      const itemSequence = written.get(match.subscription.id);
      if (itemSequence === undefined) throw new Error("Concurrent subscription inbox write failed");
      if (match.activityIds.length > end || match.messageIds.length > end) {
        next.push({ ...match, subscription: { ...match.subscription, itemSequence } });
      }
    }
    pending = next;
  }
}
