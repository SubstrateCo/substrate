import {
  activityEventGroup,
  eventChangedFields,
  type ActivityAction,
  type ActivityField,
  type EventGroup,
} from "@substrate/contracts/activity";
import { subscriptionConditionError, subscriptionLimits } from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { ActorType, EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../../core/devices/schema";
import { effectsFor } from "../../../../core/effects";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { pairKey, readablePairs, type ReadPair } from "../../../../core/permissions/readable-pairs";
import { claimReceipts } from "../../../../core/requests/once";
import { entityActivity } from "../../../activity/schema";
import {
  deliverSubscriptionEventsToInbox,
  type InboxSubscriptionMatch,
} from "../../../external-assistants/inbox/subscription-items";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { tasks } from "../../../tasks/tasks.schema";
import { admitEffect, type SubscriptionTrigger } from "../../admission/admission";
import { ownerDirectMessageEffect } from "../../admission/facts";
import { responsibleAgent } from "../../admission/record-events";
import { hintQueuedConversation } from "../../presence/queued-presence";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step, type WorkFailure } from "../../workflow";
import { conversationPairKey, visibleConversationPairs, type ConversationPair } from "../access";
import { renewThreadFollows, unexpiredSubscription } from "../automatic";
import { ensureResponsibleSubscription, type SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import { subscriptionReceipt } from "./event-receipts";
import { resolveOverlaps } from "./overlap";
import { and, eq, getTableName, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import { DateTime, Effect } from "effect";

/** The record an event is about, with what decides which subscriptions cover it. */
export type EventTarget = {
  entityId: string;
  entityType: EntityType;
  accessEntityId: string | null;
  responsibleActorEntityId: string | null;
};

/** Who made the change. */
export type EventWriter = { actorEntityId: string; kind: ActorType };

/** A written activity event, as the activity writer returns it. */
type MatchedActivity = EventTarget & {
  id: string;
  action: ActivityAction;
  changedFields: ActivityField[];
  /** The agent the event made responsible for the record, when it is an assignment. */
  responsibleAgent: unknown;
  /** Whether an active subscription may cover the record, from `subscriptionColumns`. */
  subscribed: boolean;
  unchanged?: boolean;
  taskStatus?: TaskStatus | null;
};

/**
 * A column for the activity insert's RETURNING: whether any active subscription may cover the
 * written record. It is read in the insert itself, so a write that matches nothing costs no query.
 */
export function subscriptionColumns(activity: typeof entityActivity) {
  // Drizzle leaves column references unqualified in an insert's RETURNING; see responsibleColumns.
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
    taskStatus: sql<TaskStatus | null>`case when ${row("action")} = 'status_changed' and ${row("entity_type")} = 'task' then (
      select t.status from ${tasks} t where t.organization_id = ${row("organization_id")} and t.entity_id = ${row("entity_id")}
    ) end`,
    unchanged: sql<boolean>`${row("changes")} is not null and ${row("changes")}->'before' is not distinct from ${row("changes")}->'after'`,
    subscribed: sql<boolean>`EXISTS (
      SELECT 1 FROM ${entities} se
      JOIN ${agentSubscriptions} sub ON sub.organization_id = se.organization_id AND sub.status = 'active'
        AND (sub.scope_entity_id IN (se.entity_id, se.access_entity_id)
          OR (sub.scope = 'type' AND sub.entity_types ? se.entity_type::text)
          OR (sub.scope = 'responsible'
            AND sub.agent_actor_entity_id = se.responsible_actor_entity_id))
      WHERE se.organization_id = ${row("organization_id")} AND se.entity_id = ${row("entity_id")}
    )`,
  };
}

type Subscription = Pick<
  SubscriptionRow,
  "scope" | "scopeEntityId" | "entityTypes" | "agentActorEntityId" | "groups" | "changedFields"
>;

export function subscriptionCovers(subscription: Subscription, target: EventTarget) {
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
    })
    .from(agentSubscriptions)
    .innerJoin(userAgents, eq(userAgents.id, agentSubscriptions.userAgentId))
    .leftJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId));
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
  targets: EventTarget[],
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

/**
 * The responsible subscription of each agent that an event just made responsible, created on
 * first use. Only a harness agent needs an existing direct conversation with its owner.
 */
const ensureAssigned = Effect.fn("ensureAssigned")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  events: MatchedActivity[],
  found: SubscriptionRow[],
) {
  const added: SubscriptionRow[] = [];
  const seen = new Set(
    found.flatMap((row) => (row.scope === "responsible" ? [row.agentActorEntityId] : [])),
  );
  for (const event of events) {
    const agent = responsibleAgent.safeParse(event.responsibleAgent);
    if (!agent.success || seen.has(agent.data.actorId)) continue;
    seen.add(agent.data.actorId);
    const conversationId =
      agent.data.kind === "harness"
        ? yield* ownerDirectMessageEffect(db, { ...agent.data, organizationId })
        : null;
    if (agent.data.kind === "harness" && !conversationId) continue;
    const row = yield* step(() =>
      ensureResponsibleSubscription(
        db,
        {
          organizationId,
          kind: agent.data.kind,
          userAgentId: agent.data.userAgentId,
          agentActorEntityId: agent.data.actorId,
          ownerUserId: agent.data.ownerUserId,
        },
        conversationId ? { conversationId, threadId: null } : undefined,
      ),
    );
    if (row?.status === "active") added.push(row);
  }
  return added;
});

async function writerOf(db: DatabaseExecutor, organizationId: string, actorEntityId: string) {
  const [actor] = await db
    .select({ type: actors.type })
    .from(actors)
    .where(and(eq(actors.organizationId, organizationId), eq(actors.entityId, actorEntityId)));
  return actor && ({ actorEntityId, kind: actor.type } satisfies EventWriter);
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
        select a.actor_entity_id || ':' || a.entity_id from jsonb_array_elements_text(${agentWorkItems.sourceRef}->'activityIds') ids
        join ${entityActivity} a on a.id = ids.value::uuid and a.organization_id = ${agentWorkItems.organizationId}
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
  subscription: SubscriptionRow & { observationSuppressed?: boolean };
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

const loadMatchVisibility = Effect.fn("loadMatchVisibility")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  matches: SubscriptionMatch[],
) {
  const records: ReadPair[] = [];
  const conversations: ConversationPair[] = [];
  for (const { subscription, events } of matches) {
    const { agentActorEntityId: actorEntityId, ownerUserId } = subscription;
    for (const event of events) {
      if (event.entityId !== undefined) records.push({ actorEntityId, entityId: event.entityId });
      else conversations.push({ actorEntityId, ownerUserId, conversationId: event.conversationId });
    }
  }
  const readable = yield* step(() => readablePairs(db, organizationId, records));
  const visibleConversations = yield* step(() =>
    visibleConversationPairs(db, organizationId, conversations),
  );
  return { readable, visibleConversations };
});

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
    if (options.renewAutomatic && subscription.automaticSlot !== null) renew.push(subscription.id);
    if (!subscription.standing && options.addressedAgents?.has(subscription.userAgentId)) continue;
    eligible.push({
      subscription,
      events: visible.filter(
        (event) =>
          (event.messageId || event.activityId) &&
          (options.peerFollows?.has(subscription.id) ||
            !upstream?.has(
              `${actorEntityId}:${event.entityId ?? event.threadId ?? event.messageId}`,
            )) &&
          (!subscription.standing ||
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

function observationSuppressed(subscription: SubscriptionMatch["subscription"]) {
  return (
    subscription.automaticSlot === null &&
    subscription.scope !== "responsible" &&
    !subscription.standing &&
    subscription.observationSuppressed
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
    const visibility = yield* loadMatchVisibility(db, organizationId, matches);
    const { eligible, renew } = eligibleMatches(matches, visibility, origin, options);
    const deliveries = yield* claimDeliveries(db, eligible, now);
    yield* step(() => renewThreadFollows(db, renew, now));
    if (!deliveries.length) return [];
    const { triggers, inbox, counted } = groupDeliveries(deliveries, origin, options);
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

/**
 * Matches written activity events against the organization's subscriptions, in the writer's
 * transaction. `wakes` holds `userAgentId:activityId` for events that already woke that agent
 * through a record_event item, so they do not wake it twice. `writerTurnId` is the agent turn
 * that made the change, if any.
 */
export function matchActivities(
  ...args: Parameters<typeof matchWrittenActivities>
): Promise<RealtimeHint[]> {
  return runWorkflow(matchWrittenActivities(...args));
}

const matchWrittenActivities = Effect.fn("matchWrittenActivities")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  writerActorEntityId: string,
  written: MatchedActivity[],
  wakes: ReadonlySet<string>,
  at?: Date,
  writerTurnId?: string,
): Effect.fn.Return<RealtimeHint[], WorkFailure> {
  const now = at ?? (yield* DateTime.nowAsDate);
  const events = written.filter(
    (event) =>
      !event.unchanged &&
      activityEventGroup[event.action] !== null &&
      (event.action !== "updated" || event.changedFields.length > 0),
  );
  const assigned = events.some(
    (event) => responsibleAgent.safeParse(event.responsibleAgent).success,
  );
  if (!assigned && !events.some((event) => event.subscribed)) return [];
  const found: SubscriptionMatch["subscription"][] = yield* step(() =>
    candidates(db, organizationId, events),
  );
  found.push(...(yield* ensureAssigned(db, organizationId, events, found)));
  if (!found.length) return [];
  const writer = yield* step(() => writerOf(db, organizationId, writerActorEntityId));
  if (!writer) return [];
  const matches: SubscriptionMatch[] = [];
  for (const subscription of found) {
    if (!writerHeard(subscription, writer)) continue;
    const hits = events.filter(
      (event) =>
        (subscription.standing || !wakes.has(`${subscription.userAgentId}:${event.id}`)) &&
        (subscription.taskStatus === null ||
          (event.entityType === "task" &&
            event.action === "status_changed" &&
            event.taskStatus === subscription.taskStatus)) &&
        subscriptionCovers(subscription, event) &&
        groupMatches(
          subscription,
          activityEventGroup[event.action],
          eventChangedFields(event.action, event.changedFields),
        ),
    );
    if (hits.length)
      matches.push({
        subscription,
        events: hits.map((event) => ({
          activityId: event.id,
          entityId: event.entityId,
          entityType: event.entityType,
        })),
      });
  }
  if (!matches.length) return [];
  const hops = yield* eventAgentHopsEffect(db, writer, writerTurnId);
  return yield* admitSubscriptionMatchesEffect(db, organizationId, matches, now, hops);
});
