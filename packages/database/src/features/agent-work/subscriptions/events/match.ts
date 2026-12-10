import {
  activityEventGroup,
  eventChangedFields,
  type ActivityAction,
  type ActivityField,
  type EventGroup,
} from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import { subscriptionLimits } from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { actors } from "../../../../core/actors/schema";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { entityActivity } from "../../../activity/schema";
import {
  deliverSubscriptionEventsToInbox,
  type InboxSubscriptionMatch,
} from "../../../external-assistants/inbox/subscription-items";
import { messagingConversations } from "../../../messaging/schema";
import { admit, type SubscriptionTrigger } from "../../admission/admission";
import { ownerDirectMessage } from "../../admission/facts";
import { responsibleAgent } from "../../admission/record-events";
import { agentWorkItems } from "../../queue/work-items.schema";
import { conversationPairKey, pairKey, readablePairs, visibleConversationPairs } from "../access";
import { renewThreadFollows, unexpiredSubscription } from "../automatic";
import { ensureResponsibleSubscription, type SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import { claimSubscriptionMessage } from "./message-receipts";
import { and, eq, getTableName, inArray, or, sql } from "drizzle-orm";

/** The record an event is about, with what decides which subscriptions cover it. */
export type EventTarget = {
  entityId: string;
  entityType: EntityType;
  accessEntityId: string | null;
  responsibleActorEntityId: string | null;
};

/** Who made the change. */
export type EventWriter = { actorEntityId: string; kind: "human" | "agent" };

/** A written activity event, as the activity writer returns it. */
export type MatchedActivity = EventTarget & {
  id: string;
  action: ActivityAction;
  changedFields: ActivityField[];
  /** The agent the event made responsible for the record, when it is an assignment. */
  responsibleAgent: unknown;
  /** Whether an active subscription may cover the record, from `subscriptionColumns`. */
  subscribed: boolean;
};

/**
 * A column for the activity insert's RETURNING: whether any active subscription may cover the
 * written record. It is read in the insert itself, so a write that matches nothing costs no query.
 */
export function subscriptionColumns(activity: typeof entityActivity) {
  // Drizzle leaves column references unqualified in an insert's RETURNING; see responsibleColumns.
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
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
  | "scope"
  | "scopeEntityId"
  | "entityTypes"
  | "agentActorEntityId"
  | "groups"
  | "changedFields"
  | "includeAgents"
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
      // It hears messages in its conversation, not record events.
      return false;
  }
}

/**
 * The loop rule: an agent never hears its own changes, and hears other agents' changes only when
 * its owner included them.
 */
export function writerHeard(subscription: Subscription, writer: EventWriter) {
  if (writer.actorEntityId === subscription.agentActorEntityId) return false;
  return writer.kind === "human" || subscription.includeAgents;
}

/** Whether the subscription's filter takes an event of this group and these changed fields. */
export function groupMatches(
  subscription: Subscription,
  group: EventGroup | null,
  changedFields: readonly ActivityField[] = [],
) {
  if (!group || !subscription.groups.includes(group)) return false;
  if (group !== "content" || !subscription.changedFields.length) return true;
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

/** Active subscriptions to the conversation. One indexed query, run only when one exists. */
export function conversationCandidates(db: DatabaseExecutor, conversationId: string) {
  return db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.scopeConversationId, conversationId),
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
  return db
    .select()
    .from(agentSubscriptions)
    .where(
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
 * first use. An agent whose owner has no direct conversation with it gets none yet.
 */
async function ensureAssigned(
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
    const ref = {
      organizationId,
      userAgentId: agent.data.userAgentId,
      agentActorEntityId: agent.data.actorId,
      ownerUserId: agent.data.ownerUserId,
      kind: agent.data.kind,
    };
    // A harness agent's turns post in its owner's existing DM; an external agent's events reach
    // its inbox and need no conversation.
    let destination: TurnPlace | undefined;
    if (ref.kind === "harness") {
      const conversationId = await ownerDirectMessage(db, { ...agent.data, organizationId });
      if (!conversationId) continue;
      destination = { conversationId, threadId: null };
    }
    const row = await ensureResponsibleSubscription(db, ref, destination);
    if (row?.status === "active") added.push(row);
  }
  return added;
}

async function writerOf(db: DatabaseExecutor, organizationId: string, actorEntityId: string) {
  const [actor] = await db
    .select({ type: actors.type })
    .from(actors)
    .where(and(eq(actors.organizationId, organizationId), eq(actors.entityId, actorEntityId)));
  return { actorEntityId, kind: actor?.type ?? "human" } satisfies EventWriter;
}

/**
 * How many agent-to-agent hops an event is from a person: 0 for a person's event, and one more
 * than the turn that wrote it for an agent's. Called only for an agent's event that matched.
 */
export async function eventAgentHops(
  db: DatabaseExecutor,
  writer: EventWriter,
  turnId: string | null | undefined,
) {
  if (writer.kind === "human") return 0;
  if (!turnId) return 1;
  const [turn] = await db
    .select({ hops: sql<number>`coalesce(max(${agentWorkItems.agentHops}), 0)::int` })
    .from(agentWorkItems)
    .where(and(eq(agentWorkItems.turnId, turnId), eq(agentWorkItems.source, "subscription_event")));
  return (turn?.hops ?? 0) + 1;
}

/** What a matched event is about: a record, or a channel or group conversation. */
type MatchedEvent = { activityId?: string; messageId?: string; threadId?: string | null } & (
  | { entityId: string; conversationId?: undefined }
  | { conversationId: string; entityId?: undefined }
);

export type SubscriptionMatch = {
  subscription: SubscriptionRow;
  /** The matched events and messages, each with the record or conversation it is about. */
  events: MatchedEvent[];
};

/**
 * Delivers each match whose events the agent's owner can read now: the record, or the
 * conversation. The one branch point per match is how events reach the agent: a harness agent's
 * are admitted as a subscription trigger, an external agent's are written to its inbox. Counts
 * matched events, or skipped events when admission refused the batch or the events came past the
 * hop limit, which an inbox applies here as admission applies it to triggers.
 */
export async function admitSubscriptionMatches(
  db: DatabaseExecutor,
  organizationId: string,
  matches: SubscriptionMatch[],
  now = new Date(),
  agentHops = 0,
  options: { addressedAgents?: ReadonlySet<string>; renewAutomatic?: boolean } = {},
): Promise<RealtimeHint[]> {
  const pairs = matches.flatMap(({ subscription, events }) =>
    events.map((event) => ({ subscription, event })),
  );
  const readable = await readablePairs(
    db,
    organizationId,
    pairs.flatMap(({ subscription, event }) =>
      event.entityId === undefined
        ? []
        : [{ actorEntityId: subscription.agentActorEntityId, entityId: event.entityId }],
    ),
  );
  const visibleConversations = await visibleConversationPairs(
    db,
    organizationId,
    pairs.flatMap(({ subscription, event }) =>
      event.conversationId === undefined
        ? []
        : [
            {
              actorEntityId: subscription.agentActorEntityId,
              ownerUserId: subscription.ownerUserId,
              conversationId: event.conversationId,
            },
          ],
    ),
  );
  const triggers: { trigger: SubscriptionTrigger; count: number }[] = [];
  const inbox: InboxSubscriptionMatch[] = [];
  const skipped: { id: string; count: number }[] = [];
  const renew: string[] = [];
  for (const { subscription, events } of matches) {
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
    if (options.addressedAgents?.has(subscription.userAgentId)) continue;
    // Without a destination, an external agent's: its events reach its inbox (deliversToInbox).
    if (subscription.destinationConversationId === null) {
      if (agentHops > subscriptionLimits.agentHops)
        skipped.push({ id: subscription.id, count: visible.length });
      else
        inbox.push({
          subscription: { ...subscription, itemSequence: subscription.itemSequence ?? 0 },
          activityIds: visible.flatMap((event) => event.activityId ?? []),
          messageIds: visible.flatMap((event) => event.messageId ?? []),
        });
      continue;
    }
    const groups = new Map<string, MatchedEvent[]>();
    for (const event of visible) {
      if (
        subscription.scope === "conversation" &&
        event.messageId &&
        !(await claimSubscriptionMessage(db, subscription, event.messageId))
      )
        continue;
      const key =
        subscription.scope === "conversation" && event.messageId
          ? (event.threadId ?? event.messageId)
          : "";
      const group = groups.get(key) ?? [];
      group.push(event);
      groups.set(key, group);
    }
    for (const [threadId, events] of groups) {
      const trigger: SubscriptionTrigger = {
        type: "subscription",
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
      };
      if (threadId)
        trigger.thread = {
          id: threadId,
          root: events.some((event) => event.messageId === threadId),
        };
      triggers.push({ count: events.length, trigger });
    }
  }
  await deliverSubscriptionEventsToInbox(db, inbox);
  for (const { id, count } of skipped)
    await db
      .update(agentSubscriptions)
      .set({ eventsSkipped: sql`${agentSubscriptions.eventsSkipped} + ${count}` })
      .where(eq(agentSubscriptions.id, id));
  await renewThreadFollows(db, renew, now);
  if (!triggers.length) return [];
  const { items, hints } = await admit(
    db,
    triggers.map((entry) => entry.trigger),
    now,
  );
  const admitted = new Set(
    items.flatMap((item) =>
      item.sourceRef.source === "subscription_event" ? [item.sourceRef.subscriptionId] : [],
    ),
  );
  for (const { trigger, count } of triggers) {
    const matched = admitted.has(trigger.subscription.id);
    await db
      .update(agentSubscriptions)
      .set(
        matched
          ? {
              eventsMatched: sql`${agentSubscriptions.eventsMatched} + ${count}`,
              lastEventAt: now,
            }
          : { eventsSkipped: sql`${agentSubscriptions.eventsSkipped} + ${count}` },
      )
      .where(eq(agentSubscriptions.id, trigger.subscription.id));
  }
  return hints;
}

/**
 * Matches written activity events against the organization's subscriptions, in the writer's
 * transaction. `wakes` holds `userAgentId:activityId` for events that already woke that agent
 * through a record_event item, so they do not wake it twice. `writerTurnId` is the agent turn
 * that made the change, if any.
 */
export async function matchActivities(
  db: DatabaseExecutor,
  organizationId: string,
  writerActorEntityId: string,
  written: MatchedActivity[],
  wakes: ReadonlySet<string>,
  now = new Date(),
  writerTurnId?: string,
): Promise<RealtimeHint[]> {
  const events = written.filter((event) => activityEventGroup[event.action] !== null);
  // Only a covered record, or a new assignment that may need its system subscription, costs more.
  const assigned = events.some(
    (event) => responsibleAgent.safeParse(event.responsibleAgent).success,
  );
  if (!assigned && !events.some((event) => event.subscribed)) return [];
  const found = await candidates(db, organizationId, events);
  found.push(...(await ensureAssigned(db, organizationId, events, found)));
  if (!found.length) return [];
  const writer = await writerOf(db, organizationId, writerActorEntityId);
  const matches: SubscriptionMatch[] = [];
  for (const subscription of found) {
    if (!writerHeard(subscription, writer)) continue;
    const hits = events.filter(
      (event) =>
        !wakes.has(`${subscription.userAgentId}:${event.id}`) &&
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
        events: hits.map((event) => ({ activityId: event.id, entityId: event.entityId })),
      });
  }
  if (!matches.length) return [];
  const hops = await eventAgentHops(db, writer, writerTurnId);
  return admitSubscriptionMatches(db, organizationId, matches, now, hops);
}
