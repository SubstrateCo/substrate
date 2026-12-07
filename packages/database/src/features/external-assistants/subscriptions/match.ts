import {
  activityEventGroup,
  eventChangedFields,
  type ActivityAction,
  type ActivityField,
} from "@substrate/contracts/activity";
import { subscriptionLimits } from "@substrate/contracts/agent-work";
import type { InboxSourceRef } from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { activeScopeActorCondition, entityReaders } from "../../../core/permissions/visibility";
import {
  eventAgentHops,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventTarget,
  type EventWriter,
} from "../../agent-work/subscriptions/events/match";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations, type messagingMessages } from "../../messaging/schema";
import { responsibleDeliveries, type RecordedEvent } from "../inbox/delivery";
import { externalInboxItems } from "../inbox/inbox.schema";
import { queueWakesFor, wakesQueued } from "../wake/queue";
import { externalSubscriptions } from "./subscriptions.schema";
import { and, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/*
 * External subscriptions follow the agent rules with the agent predicates: `subscriptionCovers`,
 * `groupMatches`, `writerHeard` and the hop limit of `eventAgentHops`. A candidate row names the
 * assistant's actor `agentActorEntityId`, the field those predicates read; it is an agent actor.
 *
 * Statements, beyond the agent path, which is unchanged:
 * - Activity write: 0 when no active external subscription may cover the records (the probe is
 *   a column of the activity insert). Otherwise 1 candidate read; on a match 1 write; and 1 hop
 *   read when an agent in a turn wrote the event.
 * - Discussion message: 0 when no external subscription may cover the record (the probe is a
 *   column of the record read). Otherwise the same as an activity write.
 * - Channel or group message: 0 when no external subscription hears the conversation (the probe
 *   is part of the conversation read's `subscribed`, and a column of the agent candidate read).
 *   Otherwise 1 candidate read, and on a match 1 write (plus the hop read for an agent's turn).
 * A write that loses a race for a new item's dedupe key runs once more.
 * The write also queues a wake on the assistant's live wake channels, in the same statement
 * (`queueWakesFor`): no statement is added, with or without a channel.
 */

const subscriber = alias(actors, "subscriber_actor");
/** The owner's person, through whose grants the assistant reads. */
const ownerPerson = alias(actors, "subscriber_owner");

const candidateColumns = {
  id: externalSubscriptions.id,
  organizationId: externalSubscriptions.organizationId,
  assistantId: externalSubscriptions.assistantId,
  scope: externalSubscriptions.scope,
  scopeEntityId: externalSubscriptions.scopeEntityId,
  scopeConversationId: externalSubscriptions.scopeConversationId,
  entityTypes: externalSubscriptions.entityTypes,
  groups: externalSubscriptions.groups,
  changedFields: externalSubscriptions.changedFields,
  includeAgents: externalSubscriptions.includeAgents,
  itemSequence: externalSubscriptions.itemSequence,
  /** The assistant's actor, under the name the shared predicates read. */
  agentActorEntityId: subscriber.entityId,
};

/**
 * Active subscriptions of enabled, live assistants whose actor is active: its owner is a member,
 * as `readablePairs` and `visibleConversationPairs` require of an agent. One query with the
 * caller's columns.
 */
function subscriptionsQuery<T extends Record<string, SQL>>(db: DatabaseExecutor, extra: T) {
  return db
    .select({ ...candidateColumns, ...extra })
    .from(externalSubscriptions)
    .innerJoin(
      externalAssistants,
      and(
        eq(externalAssistants.id, externalSubscriptions.assistantId),
        eq(externalAssistants.enabled, true),
        isNull(externalAssistants.deletedAt),
      ),
    )
    .innerJoin(
      subscriber,
      and(
        eq(subscriber.organizationId, externalSubscriptions.organizationId),
        eq(subscriber.externalAssistantId, externalSubscriptions.assistantId),
        activeScopeActorCondition({
          organizationId: externalSubscriptions.organizationId,
          actorEntityId: subscriber.entityId,
        }),
      ),
    )
    .innerJoin(
      ownerPerson,
      and(
        eq(ownerPerson.organizationId, externalSubscriptions.organizationId),
        eq(ownerPerson.userId, externalAssistants.userId),
        eq(ownerPerson.type, "human"),
      ),
    );
}

const uuids = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * Active subscriptions that may cover the targets, with the targets each assistant can read now
 * and the writer's actor type. One query on the indexes the agent candidate read uses.
 */
async function recordCandidates(
  db: DatabaseExecutor,
  organizationId: string,
  targets: readonly EventTarget[],
  writerActorEntityId: string,
) {
  const ids = [
    ...new Set(targets.flatMap((target) => [target.entityId, target.accessEntityId ?? []].flat())),
  ];
  const targetIds = [...new Set(targets.map((target) => target.entityId))];
  const types = [...new Set(targets.map((target) => target.entityType))];
  const subscribedRecord = sql.raw("subscribed_record.entity_id");
  return subscriptionsQuery(db, {
    // The assistant reads through its owner's grants while it is active (the join checks that):
    // the targets whose readers include the owner's person.
    readableIds: sql<string[]>`ARRAY(
      SELECT subscribed_record.entity_id::text FROM ${entities} subscribed_record
      WHERE subscribed_record.organization_id = ${organizationId}
        AND subscribed_record.entity_id IN (${uuids(targetIds)})
        AND ${ownerPerson.entityId} IN (${entityReaders(organizationId, subscribedRecord)})
    )`,
    writerType: sql<"human" | "agent" | null>`(
      SELECT writer_actor.type FROM ${actors} writer_actor
      WHERE writer_actor.organization_id = ${organizationId}
        AND writer_actor.entity_id = ${writerActorEntityId}::uuid
    )`,
  }).where(
    and(
      eq(externalSubscriptions.organizationId, organizationId),
      eq(externalSubscriptions.status, "active"),
      or(
        inArray(externalSubscriptions.scopeEntityId, ids),
        and(
          eq(externalSubscriptions.scope, "type"),
          sql`${externalSubscriptions.entityTypes} ?| ARRAY[${sql.join(
            types.map((type) => sql`${type}`),
            sql`, `,
          )}]::text[]`,
        ),
      ),
    ),
  );
}

/**
 * Active subscriptions to the conversation whose assistant's owner sees it now, the rule of
 * `visibleConversationPairs`. One query on `external_subscriptions_scope_conversation_idx`.
 */
function conversationCandidates(db: DatabaseExecutor, conversationId: string) {
  return subscriptionsQuery(db, {}).where(
    and(
      eq(externalSubscriptions.scopeConversationId, conversationId),
      eq(externalSubscriptions.status, "active"),
      exists(
        db
          .select({ id: messagingConversations.id })
          .from(messagingConversations)
          .where(
            and(
              eq(messagingConversations.id, conversationId),
              visibleConversations(db, {
                userId: externalAssistants.userId,
                organizationId: externalSubscriptions.organizationId,
              }),
            ),
          ),
      ),
    ),
  );
}

type Candidate = Awaited<ReturnType<typeof conversationCandidates>>[number];

/** The events one subscription matched, by ID. */
type ExternalSubscriptionMatch = {
  subscription: Pick<
    Candidate,
    | "id"
    | "organizationId"
    | "assistantId"
    | "scope"
    | "scopeEntityId"
    | "scopeConversationId"
    | "itemSequence"
  >;
  activityIds: string[];
  messageIds: string[];
};

/** The newest item's ID lists hold at most this many IDs each, as `InboxSourceRef` allows. */
const eventIdCap = subscriptionLimits.eventIds;

/**
 * One statement for all matches. For each subscription it appends the event IDs to its newest
 * item `subscription:<id>:<itemSequence>` while that item is unhandled and both ID lists stay
 * within the cap (a guarded update that bumps the revision). Otherwise it inserts item
 * `<itemSequence + 1>` with ON CONFLICT DO NOTHING, and moves the subscription's sequence there.
 * It also counts the matched events, and queues a wake for each new or grown item (a wake still
 * waiting for that item absorbs it). Returns the subscriptions whose events found an item.
 */
async function writeEvents(db: DatabaseExecutor, matches: readonly ExternalSubscriptionMatch[]) {
  const input = matches.map(({ subscription, activityIds, messageIds }) => {
    const source: InboxSourceRef = { subscriptionId: subscription.id };
    if (subscription.scope === "record" && subscription.scopeEntityId)
      source.entityId = subscription.scopeEntityId;
    if (subscription.scopeConversationId) source.conversationId = subscription.scopeConversationId;
    return {
      subscription_id: subscription.id,
      assistant_id: subscription.assistantId,
      organization_id: subscription.organizationId,
      sequence: subscription.itemSequence,
      source,
      activity_ids: activityIds.slice(0, eventIdCap),
      message_ids: messageIds.slice(0, eventIdCap),
      events: activityIds.length + messageIds.length,
    };
  });
  const list = (key: "activityIds" | "messageIds", added: SQL, current: SQL) =>
    sql`CASE WHEN jsonb_array_length(${added}) > 0
      THEN jsonb_build_object(${key}::text, ${current} || ${added}) ELSE '{}'::jsonb END`;
  const fits = (key: "activityIds" | "messageIds", added: SQL) =>
    sql`jsonb_array_length(coalesce(item.source_ref -> ${key}::text, '[]'::jsonb)) + jsonb_array_length(${added}) <= ${eventIdCap}`;
  const activities = sql.raw("batch.activity_ids");
  const messages = sql.raw("batch.message_ids");
  const empty = sql.raw("'[]'::jsonb");
  const current = (key: "activityIds" | "messageIds") =>
    sql`coalesce(item.source_ref -> ${key}::text, '[]'::jsonb)`;
  const rows = await db.execute<{ subscription_id: string; queued: number }>(sql`
    WITH batch AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(input)}::jsonb) AS matched(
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
      UPDATE ${externalSubscriptions} counted_subscription
      SET events_matched = counted_subscription.events_matched + batch.events,
        last_event_at = now(),
        item_sequence = CASE WHEN counted_subscription.id IN (SELECT started.subscription_id FROM started)
          THEN greatest(counted_subscription.item_sequence, batch.sequence + 1)
          ELSE counted_subscription.item_sequence END
      FROM batch
      WHERE counted_subscription.id = batch.subscription_id
        AND (counted_subscription.id IN (SELECT appended.subscription_id FROM appended)
          OR counted_subscription.id IN (SELECT started.subscription_id FROM started))
      RETURNING counted_subscription.id
    )
    SELECT appended.subscription_id::text AS subscription_id,
      (SELECT count(*) FROM queued)::int AS queued FROM appended
    UNION ALL
    SELECT started.subscription_id::text, (SELECT count(*) FROM queued)::int FROM started
  `);
  const written = [...rows];
  wakesQueued(db, written[0]?.queued ?? 0);
  return new Set(written.map((row) => row.subscription_id));
}

/**
 * Writes matched events to the assistants' inboxes. A subscription whose new item lost its key to
 * a concurrent write tries once more, one item further, where it finds that write's item.
 */
async function deliverSubscriptionEvents(
  db: DatabaseExecutor,
  matches: readonly ExternalSubscriptionMatch[],
) {
  if (!matches.length) return;
  const written = await writeEvents(db, matches);
  const raced = matches.filter((match) => !written.has(match.subscription.id));
  if (!raced.length) return;
  await writeEvents(
    db,
    raced.map((match) => ({
      ...match,
      subscription: { ...match.subscription, itemSequence: match.subscription.itemSequence + 1 },
    })),
  );
}

/** Past the hop limit, an agent's event reaches no subscription, as for agents. */
async function overHopLimit(
  db: DatabaseExecutor,
  writer: EventWriter,
  turnId: string | null | undefined,
) {
  return (await eventAgentHops(db, writer, turnId)) > subscriptionLimits.agentHops;
}

/** A written activity event, as the activity writer returns it. */
export type ExternalMatchedActivity = EventTarget &
  RecordedEvent & {
    action: ActivityAction;
    changedFields: ActivityField[];
    /** From `externalSubscriptionColumns`. */
    externalSubscribed: boolean;
  };

/**
 * Matches written activity events against external subscriptions, in the writer's transaction.
 * An event that already gave its assistant a `record_responsible` item does not come again.
 */
export async function deliverActivitiesToSubscriptions(
  db: DatabaseExecutor,
  organizationId: string,
  writerActorEntityId: string,
  written: readonly ExternalMatchedActivity[],
  writerTurnId?: string | null,
) {
  const events = written.filter(
    (event) => event.externalSubscribed && activityEventGroup[event.action] !== null,
  );
  if (!events.length) return;
  const found = await recordCandidates(db, organizationId, events, writerActorEntityId);
  if (!found.length) return;
  const writer: EventWriter = {
    actorEntityId: writerActorEntityId,
    kind: found[0]!.writerType ?? "human",
  };
  const taken = new Set(
    responsibleDeliveries(organizationId, events).map(
      (delivery) => `${delivery.assistantId}:${delivery.sourceRef.activityIds?.[0]}`,
    ),
  );
  const matches: ExternalSubscriptionMatch[] = [];
  for (const subscription of found) {
    if (!writerHeard(subscription, writer)) continue;
    const hits = events.filter(
      (event) =>
        !taken.has(`${subscription.assistantId}:${event.id}`) &&
        subscription.readableIds.includes(event.entityId) &&
        subscriptionCovers(subscription, event) &&
        groupMatches(
          subscription,
          activityEventGroup[event.action],
          eventChangedFields(event.action, event.changedFields),
        ),
    );
    if (hits.length)
      matches.push({ subscription, activityIds: hits.map((event) => event.id), messageIds: [] });
  }
  if (!matches.length || (await overHopLimit(db, writer, writerTurnId))) return;
  await deliverSubscriptionEvents(db, matches);
}

type Message = typeof messagingMessages.$inferSelect;

/**
 * A message in a record's discussion reaches the assistants subscribed to that record's comments,
 * under the rules of record events. Assistants the message addressed do not get it again.
 */
export async function deliverCommentToSubscriptions(
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
  record: EventTarget,
  writer: EventWriter,
  addressed: ReadonlySet<string>,
) {
  const found = await recordCandidates(db, organizationId, [record], writer.actorEntityId);
  const matches = found
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) &&
        !addressed.has(subscription.assistantId) &&
        subscription.readableIds.includes(record.entityId) &&
        subscriptionCovers(subscription, record) &&
        groupMatches(subscription, "comments"),
    )
    .map((subscription) => ({ subscription, activityIds: [], messageIds: [message.id] }));
  if (!matches.length || (await overHopLimit(db, writer, message.originTurnId))) return;
  await deliverSubscriptionEvents(db, matches);
}

/**
 * A message in a channel or group reaches the assistants subscribed to that conversation, top
 * level or in a thread, under the loop rules of record events. Assistants the message addressed
 * do not get it again.
 */
export async function deliverConversationMessageToSubscriptions(
  db: DatabaseExecutor,
  message: Message,
  writer: EventWriter,
  addressed: ReadonlySet<string>,
) {
  const found = await conversationCandidates(db, message.conversationId);
  const matches = found
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) && !addressed.has(subscription.assistantId),
    )
    .map((subscription) => ({ subscription, activityIds: [], messageIds: [message.id] }));
  if (!matches.length || (await overHopLimit(db, writer, message.originTurnId))) return;
  await deliverSubscriptionEvents(db, matches);
}
