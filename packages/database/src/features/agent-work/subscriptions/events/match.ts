import type { ActivityField, EventGroup } from "@substrate/contracts/activity";
import {
  policyForSubscription,
  subscriptionConditionError,
  subscriptionKindOf,
  subscriptionLimits,
} from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { ActorType, EntityType } from "@substrate/contracts/records";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../../core/devices/schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { objectActivitySubjectSql, type ObjectEventTarget } from "../../../../core/objects/events";
import { pairKey } from "../../../../core/permissions/readable-pairs";
import { claimReceipts } from "../../../../core/requests/once";
import { entityActivity } from "../../../activity/schema";
import {
  deliverSubscriptionEventsToInbox,
  type InboxSubscriptionMatch,
} from "../../../external-assistants/inbox/subscription-items";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { admitEffect, type SubscriptionTrigger } from "../../admission/admission";
import { hintQueuedConversation } from "../../presence/queued-presence";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step, type WorkFailure } from "../../workflow";
import { conversationPairKey } from "../access";
import { renewThreadFollows, unexpiredSubscription } from "../automatic";
import { agentObjectBindings } from "../object-bindings.schema";
import type { SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import { subscriptionReceipt } from "./event-receipts";
import { matchVisibility } from "./match-visibility";
import { resolveOverlaps } from "./overlap";
import { and, eq, getTableName, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import { DateTime, Effect } from "effect";

/** Who made the change. */
export type EventWriter = { actorEntityId: string; kind: ActorType };

type Subscription = Pick<
  SubscriptionRow,
  "scope" | "scopeEntityId" | "entityTypes" | "agentActorEntityId" | "groups" | "changedFields"
>;

export function subscriptionCovers(subscription: Subscription, target: ObjectEventTarget) {
  switch (subscription.scope) {
    case "record":
      return subscription.scopeEntityId === target.entityId;
    case "container":
      return subscription.scopeEntityId === target.accessEntityId;
    case "type":
      return subscription.entityTypes.includes(target.entityType);
    case "responsible":
      return subscription.agentActorEntityId === target.responsibleActorEntityId;
    case "conversation":
      return false;
  }
}

/** Suppress the subscriber's own changes to prevent self-triggered loops. */
export function writerHeard(
  subscription: Pick<SubscriptionRow, "agentActorEntityId">,
  writer: EventWriter,
) {
  return writer.actorEntityId !== subscription.agentActorEntityId;
}

/** Whether the subscription's filter takes an event of this group and these changed fields. */
export function groupMatches(
  subscription: Subscription,
  group: EventGroup | null,
  changedFields: readonly ActivityField[] = [],
) {
  if (!group || !subscription.groups.includes(group)) return false;
  if (group !== "content") return true;
  if (!subscription.changedFields.length)
    return (
      !changedFields.length ||
      changedFields.some((field) => field !== "labelIds" && field !== "folder")
    );
  return changedFields.some((field) => subscription.changedFields.includes(field));
}

/**
 * A column for the read of a message's conversation: whether an active subscription hears its
 * messages. It is read with the conversation, so a message that no subscription hears costs no
 * query.
 */
export function conversationSubscribed() {
  // Drizzle leaves column references unqualified in a one-table select; see subscriptionColumns.
  const id = sql.raw(`"${getTableName(messagingConversations)}"."id"`);
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${agentSubscriptions} sub
    WHERE sub.scope_conversation_id = ${id} AND sub.status = 'active'
      AND (sub.expires_at IS NULL OR sub.expires_at > now())
  )`;
}

function subscriptionsWithActivity(db: DatabaseExecutor) {
  return db
    .select({
      ...getTableColumns(agentSubscriptions),
      observationSuppressed: sql<boolean>`coalesce(${desktopDevices.backgroundPaused}, false)`,
      objectBinding: agentObjectBindings,
    })
    .from(agentSubscriptions)
    .innerJoin(userAgents, eq(userAgents.id, agentSubscriptions.userAgentId))
    .leftJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
    .leftJoin(
      agentObjectBindings,
      and(
        eq(agentObjectBindings.organizationId, agentSubscriptions.organizationId),
        eq(agentObjectBindings.subscriptionId, agentSubscriptions.id),
      ),
    );
}

/** Active subscriptions to the conversation. One indexed query, run only when one exists. */
export function conversationCandidates(
  db: DatabaseExecutor,
  conversationId: string,
  rootId: string,
) {
  return subscriptionsWithActivity(db).where(
    and(
      eq(agentSubscriptions.scopeConversationId, conversationId),
      or(isNull(agentSubscriptions.scopeThreadId), eq(agentSubscriptions.scopeThreadId, rootId)),
      eq(agentSubscriptions.status, "active"),
      unexpiredSubscription(),
    ),
  );
}

/** Active subscriptions that may cover the targets. One query; it finds nothing in most writes. */
export async function candidates(
  db: DatabaseExecutor,
  organizationId: string,
  targets: ObjectEventTarget[],
) {
  const ids = [
    ...new Set(targets.flatMap((target) => [target.entityId, target.accessEntityId ?? []].flat())),
  ];
  const types = [...new Set(targets.map((target) => target.entityType))];
  const responsible = [
    ...new Set(targets.flatMap((target) => target.responsibleActorEntityId ?? [])),
  ];
  return subscriptionsWithActivity(db).where(
    and(
      eq(agentSubscriptions.organizationId, organizationId),
      eq(agentSubscriptions.status, "active"),
      or(
        inArray(agentSubscriptions.scopeEntityId, ids),
        and(
          eq(agentSubscriptions.scope, "type"),
          sql`${agentSubscriptions.entityTypes} ?| ARRAY[${sql.join(
            types.map((type) => sql`${type}`),
            sql`, `,
          )}]::text[]`,
        ),
        responsible.length
          ? and(
              eq(agentSubscriptions.scope, "responsible"),
              inArray(agentSubscriptions.agentActorEntityId, responsible),
            )
          : undefined,
      ),
    ),
  );
}

type EventOrigin = {
  agentHops: number;
  originTurnId?: string;
  upstream?: ReadonlySet<string>;
};

/**
 * How many agent-to-agent hops an event is from a person: 0 for a person's event, and one more
 * than the turn that wrote it for an agent's. Called only for an agent's event that matched.
 */
export const eventAgentHopsEffect = Effect.fn("eventAgentHopsEffect")(function* (
  db: DatabaseExecutor,
  writer: EventWriter,
  turnId: string | null | undefined,
): Effect.fn.Return<EventOrigin, WorkFailure> {
  if (writer.kind === "human") return { agentHops: 0 };
  if (!turnId) return { agentHops: 1 };
  // A response on the same subject must not wake its sender again. A different
  // task or thread can satisfy an independent owner-authorized wait.
  const inputs = yield* step(() =>
    db
      .select({
        // A same-owner delegation or approval can outlive the subscription
        // turn that brought this collaboration across the owner boundary.
        hops: sql<number>`greatest(${agentWorkItems.agentHops}, (
          select max(root_input.agent_hops) from ${agentWorkItems} root_input
          where root_input.turn_id=${agentTurns.collaborationRootTurnId}
            and root_input.turn_id<>${agentTurns.id}
            and root_input.owner_user_id=${agentTurns.ownerUserId}
        ), 0)`.mapWith(Number),
        upstream: sql<string[]>`to_jsonb(array(
        select m.author_actor_entity_id || ':' || coalesce(c.subject_entity_id, m.thread_id, m.id)
        from jsonb_array_elements_text(${agentWorkItems.sourceRef}->'messageIds') ids
        join ${messagingMessages} m on m.id = ids.value::uuid
        join ${messagingConversations} c on c.id = m.conversation_id
        union
         select a.actor_entity_id || ':' || lineage.entity_id
         from jsonb_array_elements_text(${agentWorkItems.sourceRef}->'activityIds') ids
         join ${entityActivity} a on a.id = ids.value::uuid and a.organization_id = ${agentWorkItems.organizationId}
         -- Legacy watches match the audit's table; bound watches match its row.
         -- Retain both subjects even when the input used the other subscription path.
         cross join lateral (values (a.entity_id), (${objectActivitySubjectSql({
           entityType: sql`a.entity_type`,
           action: sql`a.action`,
           relatedEntityId: sql`a.related_entity_id`,
           entityId: sql`a.entity_id`,
         })})) lineage(entity_id)
      ))`,
      })
      .from(agentTurns)
      .leftJoin(
        agentWorkItems,
        and(
          eq(agentWorkItems.turnId, agentTurns.id),
          eq(agentWorkItems.source, "subscription_event"),
        ),
      )
      .where(
        and(eq(agentTurns.id, turnId), eq(agentTurns.agentActorEntityId, writer.actorEntityId)),
      ),
  );
  if (!inputs.length) return { agentHops: 1 };
  return {
    agentHops: Math.max(...inputs.map((input) => input.hops)) + 1,
    originTurnId: turnId,
    upstream: new Set(inputs.flatMap((input) => input.upstream)),
  };
});

/** What a matched event is about: a record, or a channel or group conversation. */
type MatchedEvent = {
  activityId?: string;
  messageId?: string;
  threadId?: string | null;
  entityType?: EntityType;
} & (
  | { entityId: string; conversationId?: undefined }
  | { conversationId: string; entityId?: undefined }
);

export type SubscriptionMatch = {
  subscription: SubscriptionRow & {
    observationSuppressed?: boolean;
    objectBinding?: typeof agentObjectBindings.$inferSelect | null;
  };
  /** The matched events and messages, each with the record or conversation it is about. */
  events: MatchedEvent[];
};

/**
 * Admits each match whose events the agent's owner can read now: the record, or the
 * conversation. Counts matched events, or skipped events when admission refused the batch.
 */
export function admitSubscriptionMatches(
  ...args: Parameters<typeof admitSubscriptionMatchesEffect>
): Promise<RealtimeHint[]> {
  return runWorkflow(admitSubscriptionMatchesEffect(...args));
}

type MatchOptions = {
  peerFollows?: ReadonlySet<string>;
  addressedAgents?: ReadonlySet<string>;
  directActors?: ReadonlySet<string>;
  newRequest?: boolean;
  renewAutomatic?: boolean;
};

function eligibleMatches(
  matches: SubscriptionMatch[],
  {
    readable,
    visibleConversations,
  }: { readable: ReadonlySet<string>; visibleConversations: ReadonlySet<string> },
  { upstream }: EventOrigin,
  options: MatchOptions,
) {
  const renew: string[] = [];
  const eligible: SubscriptionMatch[] = [];
  for (const { subscription, events } of matches) {
    if (
      subscriptionConditionError(subscription) ||
      (subscription.standing && !subscription.instructions.trim())
    )
      continue;
    const actorEntityId = subscription.agentActorEntityId;
    const visible = events.filter((event) =>
      event.entityId === undefined
        ? visibleConversations.has(
            conversationPairKey({ actorEntityId, conversationId: event.conversationId }),
          )
        : readable.has(pairKey({ actorEntityId, entityId: event.entityId })),
    );
    if (!visible.length) continue;
    const kind = subscriptionKindOf(subscription);
    const policy = policyForSubscription(subscription);
    if (options.renewAutomatic && kind === "thread_follow") renew.push(subscription.id);
    if (policy.suppressWhenAddressed && options.addressedAgents?.has(subscription.userAgentId))
      continue;
    eligible.push({
      subscription,
      events: visible.filter(
        (event) =>
          (event.messageId || event.activityId) &&
          (options.peerFollows?.has(subscription.id) ||
            !upstream?.has(
              `${actorEntityId}:${event.entityId ?? event.threadId ?? event.messageId}`,
            )) &&
          (kind !== "standing" ||
            subscription.scopeThreadId === null ||
            event.threadId === subscription.scopeThreadId),
      ),
    });
  }
  return { eligible, renew };
}

const claimDeliveries = Effect.fn("claimDeliveries")(function* (
  db: DatabaseExecutor,
  matches: SubscriptionMatch[],
  now: Date,
) {
  const deliveries: SubscriptionMatch[] = [];
  // Claim losers too: the winning watch may be paused or removed before replay.
  const resolved = resolveOverlaps(matches);
  const receipts = resolved.flatMap(({ subscription, events }) =>
    events.map(({ event }) => subscriptionReceipt(subscription, event)),
  );
  const fresh = yield* step(() => claimReceipts(db, receipts));
  let index = 0;
  for (const { subscription, events } of resolved) {
    const claimed: MatchedEvent[] = [];
    for (const { event, decision } of events) {
      if (!fresh.has(index++)) continue;
      if (decision.type === "deliver") {
        claimed.push(event);
        continue;
      }
      if (subscription.scope === "conversation" && event.messageId)
        effectsFor(db).track({
          event: "agent_subscription_suppressed",
          id: `${subscription.id}:${event.messageId}`,
          timestamp: now,
          userId: subscription.ownerUserId,
          organizationId: subscription.organizationId,
          properties: {
            agent_id: subscription.userAgentId,
            subscription_id: subscription.id,
            source_message_id: event.messageId,
            reason: "overlapping_watch",
            overlap_reason: decision.reason,
            winning_subscription_id: decision.winningSubscriptionId,
          },
        });
    }
    if (claimed.length) deliveries.push({ subscription, events: claimed });
  }
  return deliveries;
});

// Serialize queue admission with pause/revision changes, which invalidate queued work.
// If the edit wins, PostgreSQL rechecks the predicate against the new row.
async function currentDeliveries(db: DatabaseExecutor, deliveries: SubscriptionMatch[]) {
  const versions = deliveries.map(({ subscription: { id, revision } }) => ({ id, revision }));
  const rows = await db
    .update(agentSubscriptions)
    .set({ revision: agentSubscriptions.revision })
    .from(
      sql`jsonb_to_recordset(${JSON.stringify(versions)}::jsonb) as v(id uuid, revision integer)`,
    )
    .where(
      and(
        eq(agentSubscriptions.id, sql`v.id`),
        eq(agentSubscriptions.revision, sql`v.revision`),
        eq(agentSubscriptions.status, "active"),
      ),
    )
    .returning({ id: agentSubscriptions.id, revision: agentSubscriptions.revision });
  const current = new Map(rows.map(({ id, revision }) => [id, revision]));
  return deliveries.filter(
    ({ subscription }) => current.get(subscription.id) === subscription.revision,
  );
}

function observationSuppressed(subscription: SubscriptionMatch["subscription"]) {
  return (
    policyForSubscription(subscription).optionalObservation && subscription.observationSuppressed
  );
}

function groupDeliveries(
  deliveries: SubscriptionMatch[],
  { agentHops, originTurnId }: EventOrigin,
  options: MatchOptions,
) {
  const triggers: SubscriptionTrigger[] = [];
  const inbox = new Map<string, InboxSubscriptionMatch>();
  const counted: SubscriptionMatch[] = [];
  for (const delivery of deliveries) {
    const { subscription, events: claimed } = delivery;
    if (subscription.destinationConversationId === null) {
      if (agentHops > subscriptionLimits.agentHops) {
        counted.push(delivery);
        continue;
      }
      // The inbox write counts its own events and needs one batch row per subscription.
      const batch: InboxSubscriptionMatch = inbox.get(subscription.id) ?? {
        subscription: { ...subscription, itemSequence: subscription.itemSequence ?? 0 },
        activityIds: [],
        messageIds: [],
      };
      for (const event of claimed) {
        if (event.activityId) batch.activityIds.push(event.activityId);
        if (event.messageId) batch.messageIds.push(event.messageId);
      }
      inbox.set(subscription.id, batch);
      continue;
    }
    counted.push(delivery);
    const groups = Map.groupBy(claimed, (event) => {
      if (subscription.scope === "responsible" && event.entityType === "task")
        return event.entityId;
      if (subscription.scope === "conversation") return event.threadId ?? event.messageId;
      return undefined;
    });
    for (const [threadId, events] of groups) {
      // Only hop depth crosses the owner boundary, never another owner's goal or controls.
      const peerFollow = options.peerFollows?.has(subscription.id);
      const trigger: SubscriptionTrigger = {
        type: "subscription",
        addressed: options.directActors?.has(subscription.agentActorEntityId),
        newRequest: peerFollow || options.newRequest,
        observationSuppressed: observationSuppressed(subscription),
        subscription: {
          ...subscription,
          destination: {
            conversationId: subscription.destinationConversationId,
            threadId: subscription.destinationThreadId,
          },
        },
        activityIds: events.flatMap((event) => event.activityId ?? []),
        messageIds: events.flatMap((event) => event.messageId ?? []),
        agentHops,
        originTurnId: peerFollow ? undefined : originTurnId,
      };
      if (threadId && subscription.scope === "responsible") trigger.responsibleTaskId = threadId;
      else if (threadId)
        trigger.thread = {
          id: threadId,
          root: events.some((event) => event.messageId === threadId),
        };
      triggers.push(trigger);
    }
  }
  return { triggers, inbox: [...inbox.values()], counted };
}

const countMatches = Effect.fn("countMatches")(function* (
  db: DatabaseExecutor,
  deliveries: SubscriptionMatch[],
  admitted: ReadonlySet<string>,
  now: Date,
) {
  const counts = new Map<
    string,
    { id: string; matched: number; skipped: number; heard: boolean }
  >();
  for (const { subscription, events } of deliveries) {
    const id = subscription.id;
    const row = counts.get(id) ?? { id, matched: 0, skipped: 0, heard: false };
    if (admitted.has(id)) row.matched += events.length;
    else row.skipped += events.length;
    row.heard ||= row.matched > 0 || !!observationSuppressed(subscription);
    counts.set(id, row);
  }
  yield* step(() =>
    db
      .update(agentSubscriptions)
      .set({
        eventsMatched: sql`${agentSubscriptions.eventsMatched} + c.matched`,
        eventsSkipped: sql`${agentSubscriptions.eventsSkipped} + c.skipped`,
        lastEventAt: sql`case when c.heard then ${now.toISOString()}::timestamptz else ${agentSubscriptions.lastEventAt} end`,
      })
      .from(sql`jsonb_to_recordset(${JSON.stringify([...counts.values()])}::jsonb)
        as c(id uuid, matched integer, skipped integer, heard boolean)`)
      .where(eq(agentSubscriptions.id, sql`c.id`)),
  );
});

export const admitSubscriptionMatchesEffect = Effect.fn("admitSubscriptionMatchesEffect")(
  function* (
    db: DatabaseExecutor,
    organizationId: string,
    matches: SubscriptionMatch[],
    at?: Date,
    origin: EventOrigin = { agentHops: 0 },
    options: MatchOptions = {},
  ): Effect.fn.Return<RealtimeHint[], WorkFailure> {
    if (origin.agentHops && !origin.originTurnId) return [];
    const now = at ?? (yield* DateTime.nowAsDate);
    const visibility = yield* step(() => matchVisibility(db, organizationId, matches));
    const { eligible, renew } = eligibleMatches(visibility.current, visibility, origin, options);
    const deliveries = yield* claimDeliveries(db, eligible, now);
    yield* step(() => renewThreadFollows(db, renew, now));
    if (!deliveries.length) return [];
    const current = yield* step(() => currentDeliveries(db, deliveries));
    const { triggers, inbox, counted } = groupDeliveries(current, origin, options);
    if (inbox.length) yield* step(() => deliverSubscriptionEventsToInbox(db, inbox));
    if (!counted.length) return [];
    const { items, hints } = yield* admitEffect(db, triggers, now);
    const admitted = new Set(
      items.flatMap((item) =>
        item.sourceRef.source === "subscription_event" ? [item.sourceRef.subscriptionId] : [],
      ),
    );
    yield* countMatches(db, counted, admitted, now);
    for (const { subscription } of counted)
      if (admitted.has(subscription.id) && subscription.scopeConversationId)
        hintQueuedConversation(db, subscription.scopeConversationId);
    return hints;
  },
);
