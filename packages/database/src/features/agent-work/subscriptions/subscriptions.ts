import { eventGroups, type ActivityField, type EventGroup } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  sessionKeys,
  subscriptionLimits,
  subscriptionMachine,
  type CreatedSubscriptionScope,
} from "@substrate/contracts/agent-work";
import type { AgentKind } from "@substrate/contracts/agents";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { effectsFor } from "../../../core/effects";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { requireThreadRoot, visibleConversations } from "../../messaging/access";
import { messagingConversations } from "../../messaging/schema";
import { createMessagingService } from "../../messaging/service";
import { inStates } from "../machine-sql";
import { requirePlace } from "../place";
import { dropPendingSessionItems } from "../queue/items";
import type { AgentRef } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { pairKey, readablePairs } from "./access";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, count, eq, isNull, ne } from "drizzle-orm";

export type SubscriptionRow = typeof agentSubscriptions.$inferSelect;

/**
 * The agent a subscription is for, with its kind, which decides how events reach it: a harness
 * agent's as turns that post to a destination, an external agent's as inbox items.
 */
export type SubscribingAgent = AgentRef & { kind: AgentKind };

/**
 * Whether events reach the subscription's agent as inbox items: an external agent's, which has no
 * destination and numbers its items (agent_subscriptions_delivery_check).
 */
export const deliversToInbox = (row: Pick<SubscriptionRow, "destinationConversationId">) =>
  row.destinationConversationId === null;

const noDestination =
  "An external agent's subscription has no destination: its events reach its inbox.";

/** Who asks for a change. Only the owner includes other agents' changes. */
export type SubscriptionCaller = "agent" | "owner";

type Owner = Pick<SessionIdentity, "organizationId" | "userId">;

export const includeAgentsRefused =
  "Only your owner can include changes made by other agents. Ask them in a reply if you need it.";
const ownerPauseRefused =
  "Your owner paused this subscription. Only your owner can resume it; ask them in a reply.";

export const conversationKindRefused =
  "An agent can subscribe only to channels and groups. For a record's discussion, subscribe to the record with events comments.";
export const conversationFilterRefused =
  "A conversation subscription hears messages, not record events. Leave events and changed fields out.";

export interface NewSubscription {
  scope: CreatedSubscriptionScope;
  /** The record of a record scope. For a container scope, a container or any record in it. */
  recordId?: string;
  recordTypes?: EntityType[];
  /** The channel or group of a conversation scope. */
  conversationId?: string;
  /** The watched root message. Left out: the whole conversation. */
  threadId?: string;
  /** Left out: every group. A conversation scope takes none. */
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  includeAgents?: boolean;
  instructions: string;
  /** Left out or null: the owner's direct conversation with the agent. */
  destination?: TurnPlace | null;
}

export interface SubscriptionChanges {
  /** Left out: unchanged. Null: the whole conversation. */
  threadId?: string | null;
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  entityTypes?: EntityType[];
  includeAgents?: boolean;
  instructions?: string;
  paused?: boolean;
  destination?: TurnPlace | null;
}

const ownerOf = (agent: Pick<AgentRef, "organizationId" | "ownerUserId">): Owner => ({
  organizationId: agent.organizationId,
  userId: agent.ownerUserId,
});

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value) => right.includes(value));

function changed(
  db: DatabaseExecutor,
  row: Pick<SubscriptionRow, "ownerUserId" | "organizationId">,
) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(row.ownerUserId),
    domain: "agent-work",
    workOrganizationId: row.organizationId,
  });
}

function checkText(input: { instructions?: string }) {
  if (
    input.instructions !== undefined &&
    input.instructions.length > subscriptionLimits.instructions
  )
    throw new ValidationError(
      `Keep instructions to ${subscriptionLimits.instructions} characters or fewer.`,
    );
}

function checkFilter(input: { groups?: EventGroup[]; entityTypes?: EntityType[] }) {
  if (input.groups !== undefined && !input.groups.length)
    throw new ValidationError("Choose at least one kind of event.");
  if (input.entityTypes !== undefined && !input.entityTypes.length)
    throw new ValidationError("Choose at least one record type.");
}

function checkAuthority(
  caller: SubscriptionCaller,
  input: { includeAgents?: boolean },
  current: Pick<SubscriptionRow, "includeAgents"> | null,
) {
  if (caller === "owner") return;
  if (input.includeAgents && !current?.includeAgents)
    throw new ValidationError(includeAgentsRefused);
}

async function destinationOf(
  db: DatabaseExecutor,
  agent: AgentRef,
  place: TurnPlace | null | undefined,
): Promise<TurnPlace> {
  const owner = ownerOf(agent);
  if (place) {
    await requirePlace(db, owner, place);
    return place;
  }
  const direct = await createMessagingService(db, owner).createConversation({
    kind: "agent_dm",
    agentIds: [agent.userAgentId],
  });
  return { conversationId: direct.id, threadId: null };
}

/** The scope record, which the agent's owner must be able to read. A container scope uses the record's container. */
async function scopeEntity(
  db: DatabaseExecutor,
  agent: AgentRef,
  scope: "record" | "container",
  recordId: string,
) {
  const readable = await readablePairs(db, agent.organizationId, [
    { actorEntityId: agent.agentActorEntityId, entityId: recordId },
  ]);
  if (!readable.has(pairKey({ actorEntityId: agent.agentActorEntityId, entityId: recordId })))
    throw new AccessDeniedError();
  const [entity] = await db
    .select({ accessEntityId: entities.accessEntityId })
    .from(entities)
    .where(and(eq(entities.organizationId, agent.organizationId), eq(entities.entityId, recordId)));
  if (!entity) throw new AccessDeniedError();
  return scope === "container" ? entity.accessEntityId : recordId;
}

/**
 * The channel or group of a conversation scope. It must be in the agent's workspace, and the
 * agent's owner must see it.
 */
async function scopeConversation(db: DatabaseExecutor, agent: AgentRef, conversationId: string) {
  const [conversation] = await db
    .select({ kind: messagingConversations.kind })
    .from(messagingConversations)
    .where(
      and(
        eq(messagingConversations.id, conversationId),
        eq(messagingConversations.organizationId, agent.organizationId),
        visibleConversations(db, ownerOf(agent)),
      ),
    );
  if (!conversation) throw new AccessDeniedError();
  if (conversation.kind !== "channel" && conversation.kind !== "group")
    throw new ValidationError(conversationKindRefused);
  return conversationId;
}

type Target = {
  scopeEntityId: string | null;
  scopeConversationId: string | null;
  scopeThreadId: string | null;
  recordTypes: EntityType[];
};

async function existingSubscription(
  db: DatabaseExecutor,
  agent: AgentRef,
  scope: NewSubscription["scope"],
  target: Target,
) {
  const { scopeEntityId, scopeConversationId, scopeThreadId } = target;
  const thread = scopeThreadId
    ? eq(agentSubscriptions.scopeThreadId, scopeThreadId)
    : isNull(agentSubscriptions.scopeThreadId);
  const rows = await db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.organizationId, agent.organizationId),
        eq(agentSubscriptions.userAgentId, agent.userAgentId),
        eq(agentSubscriptions.scope, scope),
        scopeEntityId ? eq(agentSubscriptions.scopeEntityId, scopeEntityId) : undefined,
        scopeConversationId
          ? eq(agentSubscriptions.scopeConversationId, scopeConversationId)
          : undefined,
        scopeConversationId ? thread : undefined,
      ),
    );
  return rows.find(
    (row) => scopeEntityId || scopeConversationId || sameSet(row.entityTypes, target.recordTypes),
  );
}

async function targetOf(
  db: DatabaseExecutor,
  agent: AgentRef,
  input: NewSubscription,
): Promise<Target> {
  const recordTypes = [...new Set(input.recordTypes ?? [])];
  switch (input.scope) {
    case "record":
    case "container":
      return {
        scopeEntityId: await scopeEntity(db, agent, input.scope, input.recordId!),
        scopeConversationId: null,
        scopeThreadId: null,
        recordTypes,
      };
    case "type":
      return { scopeEntityId: null, scopeConversationId: null, scopeThreadId: null, recordTypes };
    case "conversation": {
      const conversationId = await scopeConversation(db, agent, input.conversationId!);
      if (input.threadId) await requireThreadRoot(db, conversationId, input.threadId);
      return {
        scopeEntityId: null,
        scopeConversationId: conversationId,
        scopeThreadId: input.threadId ?? null,
        recordTypes,
      };
    }
  }
}

/**
 * Creates a subscription, active at once. A subscription with the same agent, scope and target
 * already exists: returns it unchanged, with created false. An automatic follow becomes persistent
 * when explicitly subscribed to, within the manual subscription budget.
 */
export async function createSubscription(
  db: DatabaseExecutor,
  agent: SubscribingAgent,
  input: NewSubscription,
  caller: SubscriptionCaller,
  now = new Date(),
): Promise<{ subscription: SubscriptionRow; created: boolean }> {
  checkText(input);
  checkFilter({ groups: input.groups, entityTypes: input.recordTypes });
  checkAuthority(caller, input, null);
  const needsRecord = input.scope === "record" || input.scope === "container";
  if (needsRecord !== (input.recordId !== undefined))
    throw new ValidationError(
      needsRecord ? "Name the record." : "Leave the record out for this scope.",
    );
  if ((input.scope === "type") !== (input.recordTypes !== undefined))
    throw new ValidationError(
      input.scope === "type"
        ? "Name the record types."
        : "Leave the record types out for this scope.",
    );
  const conversation = input.scope === "conversation";
  if (conversation !== (input.conversationId !== undefined))
    throw new ValidationError(
      conversation ? "Name the channel or group." : "Leave the conversation out for this scope.",
    );
  if (conversation && (input.groups !== undefined || input.changedFields !== undefined))
    throw new ValidationError(conversationFilterRefused);
  const inbox = agent.kind === "external";
  if (inbox && input.destination) throw new ValidationError(noDestination);
  if (!conversation && input.threadId !== undefined)
    throw new ValidationError("Only a conversation subscription can have a threadId.");
  const target = await targetOf(db, agent, input);
  const existing = await existingSubscription(db, agent, input.scope, target);
  if (existing?.automaticSlot === null) return { subscription: existing, created: false };
  const [held] = await db
    .select({ count: count() })
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.userAgentId, agent.userAgentId),
        ne(agentSubscriptions.scope, "responsible"),
        isNull(agentSubscriptions.automaticSlot),
      ),
    );
  if ((held?.count ?? 0) >= subscriptionLimits.perAgent)
    throw new ValidationError(
      `An agent has at most ${subscriptionLimits.perAgent} subscriptions. Remove one first.`,
    );
  if (existing) {
    await updateSubscription(
      db,
      existing,
      {
        instructions: input.instructions,
        includeAgents: input.includeAgents,
        destination: input.destination,
      },
      caller,
      now,
    );
    const [promoted] = await db
      .update(agentSubscriptions)
      .set({
        automaticSlot: null,
        expiresAt: null,
        createdBy: caller,
        updatedAt: now,
      })
      .where(eq(agentSubscriptions.id, existing.id))
      .returning();
    if (!promoted) return createSubscription(db, agent, input, caller, now);
    changed(db, promoted);
    return { subscription: promoted, created: false };
  }
  // The one branch by kind: turns post to a destination, inbox items number themselves.
  const delivery = inbox
    ? { itemSequence: 0 }
    : await destinationOf(db, agent, input.destination).then((place) => ({
        destinationConversationId: place.conversationId,
        destinationThreadId: place.threadId,
      }));
  const [row] = await db
    .insert(agentSubscriptions)
    .values({
      organizationId: agent.organizationId,
      userAgentId: agent.userAgentId,
      agentActorEntityId: agent.agentActorEntityId,
      ownerUserId: agent.ownerUserId,
      scope: input.scope,
      scopeEntityId: target.scopeEntityId,
      scopeConversationId: target.scopeConversationId,
      scopeThreadId: target.scopeThreadId,
      entityTypes: target.recordTypes,
      // A conversation scope has no group filter; the column needs one group.
      groups: conversation ? ["comments"] : [...new Set(input.groups ?? eventGroups)],
      changedFields: [...new Set(input.changedFields ?? [])],
      includeAgents: input.includeAgents ?? false,
      status: "active",
      createdBy: caller,
      instructions: input.instructions,
      ...delivery,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    // A concurrent call created the same subscription.
    const raced = await existingSubscription(db, agent, input.scope, target);
    if (!raced) throw new Error("The subscription was not saved.");
    return { subscription: raced, created: false };
  }
  changed(db, row);
  return { subscription: row, created: true };
}

function requireDestination(destination: TurnPlace | undefined) {
  if (!destination) throw new Error("A harness agent's subscription needs a destination.");
  return destination;
}

/**
 * The system subscription to the records the agent is responsible for, created on first use. A
 * harness agent's posts to `destination`, the owner's existing direct conversation with it: a
 * record write never opens a conversation. An external agent's reaches its inbox.
 */
export async function ensureResponsibleSubscription(
  db: DatabaseExecutor,
  agent: SubscribingAgent,
  destination: TurnPlace | undefined,
  now = new Date(),
) {
  const { kind, ...ref } = agent;
  const place = kind === "harness" ? requireDestination(destination) : null;
  const delivery = place
    ? { destinationConversationId: place.conversationId, destinationThreadId: place.threadId }
    : { itemSequence: 0 };
  await db
    .insert(agentSubscriptions)
    .values({
      ...ref,
      scope: "responsible",
      groups: [...eventGroups],
      status: "active",
      createdBy: "system",
      ...delivery,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.agentActorEntityId, agent.agentActorEntityId),
        eq(agentSubscriptions.scope, "responsible"),
      ),
    );
  return row;
}

/** Drops the subscription's queued events. An inbox subscription queues none: its items stay. */
async function dropQueued(db: DatabaseExecutor, row: SubscriptionRow, reason: string) {
  if (deliversToInbox(row)) return;
  await dropPendingSessionItems(
    db,
    { userAgentId: row.userAgentId, key: sessionKeys.subscription(row.id) },
    reason,
    eq(agentWorkItems.source, "subscription_event"),
  );
}

/**
 * Applies the supplied changes at once. Only the owner includes other agents' changes or resumes
 * what the owner paused.
 */
export async function updateSubscription(
  db: DatabaseExecutor,
  row: SubscriptionRow,
  changes: SubscriptionChanges,
  caller: SubscriptionCaller,
  now = new Date(),
) {
  checkText(changes);
  checkFilter(changes);
  checkAuthority(caller, changes, row);
  if (changes.entityTypes !== undefined && row.scope !== "type")
    throw new ValidationError("Only a type subscription has record types.");
  if (
    row.scope === "conversation" &&
    (changes.groups !== undefined || changes.changedFields !== undefined)
  )
    throw new ValidationError(conversationFilterRefused);
  const { paused, destination, threadId, ...fields } = changes;
  const values: Partial<typeof agentSubscriptions.$inferInsert> = { ...fields, updatedAt: now };
  if (threadId !== undefined) {
    if (row.automaticSlot !== null && threadId !== row.scopeThreadId)
      throw new ValidationError(
        "An automatic follow watches its original thread. Create a manual subscription to watch another target.",
      );
    if (row.scope !== "conversation")
      throw new ValidationError("Only a conversation subscription can have a threadId.");
    await scopeConversation(db, row, row.scopeConversationId!);
    if (threadId) await requireThreadRoot(db, row.scopeConversationId!, threadId);
    const existing = await existingSubscription(db, row, "conversation", {
      scopeEntityId: null,
      scopeConversationId: row.scopeConversationId,
      scopeThreadId: threadId,
      recordTypes: [],
    });
    if (existing && existing.id !== row.id)
      throw new ValidationError(
        "You already watch this target. Update its existing subscription instead.",
      );
    values.scopeThreadId = threadId;
  }
  if (fields.groups) values.groups = [...new Set(fields.groups)];
  if (fields.changedFields) values.changedFields = [...new Set(fields.changedFields)];
  if (fields.entityTypes) values.entityTypes = [...new Set(fields.entityTypes)];
  if (destination !== undefined) {
    if (deliversToInbox(row)) throw new ValidationError(noDestination);
    const target = await destinationOf(db, row, destination);
    values.destinationConversationId = target.conversationId;
    values.destinationThreadId = target.threadId;
  }
  let event: "pause" | "resume" | null = null;
  if (paused === true && row.status === "active") {
    event = "pause";
    values.status = subscriptionMachine.events.pause.to;
    values.pauseReason = caller;
  }
  if (paused === false && row.status === "paused") {
    if (caller === "agent" && row.pauseReason === "owner")
      throw new ValidationError(ownerPauseRefused);
    event = "resume";
    values.status = subscriptionMachine.events.resume.to;
    values.pauseReason = null;
  }
  const [updated] = await db
    .update(agentSubscriptions)
    .set(values)
    .where(
      and(
        eq(agentSubscriptions.id, row.id),
        event ? inStates(agentSubscriptions.status, subscriptionMachine.from(event)) : undefined,
      ),
    )
    .returning();
  if (!updated) throw new ConflictError("The subscription changed. Try again.");
  if (updated.status === "paused" && row.status === "active")
    await dropQueued(db, updated, "subscription_paused");
  if (values.destinationConversationId && updated.destinationConversationId)
    await db
      .update(agentSessions)
      .set({
        destinationConversationId: updated.destinationConversationId,
        destinationThreadId: updated.destinationThreadId,
        updatedAt: now,
      })
      .where(
        and(
          eq(agentSessions.userAgentId, updated.userAgentId),
          eq(agentSessions.key, sessionKeys.subscription(updated.id)),
        ),
      );
  changed(db, updated);
  return updated;
}

/**
 * Deletes the subscription and drops its queued events. Work it already did stays, and so do the
 * inbox items it made.
 */
export async function deleteSubscription(db: DatabaseExecutor, row: SubscriptionRow) {
  await dropQueued(db, row, "subscription_deleted");
  await db.delete(agentSubscriptions).where(eq(agentSubscriptions.id, row.id));
  changed(db, row);
}

/** A subscription of the owner's agent, or AccessDeniedError. */
export async function requireSubscription(
  db: DatabaseExecutor,
  owner: Owner,
  subscriptionId: string,
  userAgentId?: string,
) {
  const [row] = await db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.id, subscriptionId),
        eq(agentSubscriptions.organizationId, owner.organizationId),
        eq(agentSubscriptions.ownerUserId, owner.userId),
        userAgentId ? eq(agentSubscriptions.userAgentId, userAgentId) : undefined,
      ),
    );
  if (!row) throw new AccessDeniedError();
  return row;
}

/** Deletes every subscription of a deleted agent. */
export async function deleteAgentSubscriptions(db: DatabaseExecutor, userAgentId: string) {
  await db.delete(agentSubscriptions).where(eq(agentSubscriptions.userAgentId, userAgentId));
}
