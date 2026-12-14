import { eventGroups, type ActivityField, type EventGroup } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  sessionKeys,
  subscriptionConditionError,
  subscriptionLimits,
  subscriptionMachine,
  type CreatedSubscriptionScope,
  type InboxSourceRef,
  type RecordSubscriptionScope,
  type AgentWorkCaller,
} from "@substrate/contracts/agent-work";
import type { AgentKind } from "@substrate/contracts/agents";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { effectsFor } from "../../../core/effects";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entityActivity } from "../../activity/schema";
import { requireThreadRoot, visibleConversations } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { createMessagingService } from "../../messaging/service";
import { tasks } from "../../tasks/tasks.schema";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { inStates } from "../machine-sql";
import { requirePlace } from "../place";
import type { AgentOwner, AgentRef } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { pairKey, readablePairs } from "./access";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, count, eq, isNull, ne, or, sql, inArray } from "drizzle-orm";

export type SubscriptionRow = typeof agentSubscriptions.$inferSelect;

export type SubscribingAgent = AgentRef & { kind: AgentKind };

/** Inbox subscriptions have a sequence instead of a turn destination. */
export const deliversToInbox = (row: Pick<SubscriptionRow, "destinationConversationId">) =>
  row.destinationConversationId === null;

const noDestination =
  "An external agent's subscription has no destination: its events reach its inbox.";

const ownerPauseRefused =
  "Your owner paused this subscription. Only your owner can resume it; ask them in a reply.";

export const conversationKindRefused =
  "An agent can subscribe only to channels and groups. For a record's discussion, subscribe to the record with events comments.";
export const conversationFilterRefused =
  "A conversation subscription hears messages, not record events. Leave events and changed fields out.";

export interface NewSubscription {
  taskStatus?: TaskStatus;
  stopOnCompletion?: boolean;
  standing?: boolean;
  allowReport?: boolean;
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
  instructions: string;
  /** Left out or null: the owner's direct conversation with the agent. */
  destination?: TurnPlace | null;
}

export interface SubscriptionChanges {
  taskStatus?: TaskStatus | null;
  standing?: boolean;
  allowReport?: boolean;
  /** Left out: unchanged. Null: the whole conversation. */
  threadId?: string | null;
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  entityTypes?: EntityType[];
  instructions?: string;
  paused?: boolean;
  destination?: TurnPlace | null;
}

const ownerOf = (agent: AgentOwner): WorkspaceIdentity => ({
  organizationId: agent.organizationId,
  userId: agent.ownerUserId,
});

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value) => right.includes(value));

function changed(db: DatabaseExecutor, row: AgentOwner) {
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

async function checkStatusTarget(
  db: DatabaseExecutor,
  organizationId: string,
  scope: SubscriptionRow["scope"],
  entityId: string | null,
) {
  if (!entityId) return;
  const [target] = await db
    .select({ type: entities.entityType })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.entityId, entityId)));
  if (target?.type !== (scope === "record" ? "task" : "project"))
    throw new ValidationError("Choose a task or a project for a task status condition.");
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
  scope: RecordSubscriptionScope,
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
  caller: AgentWorkCaller,
  now = new Date(),
): Promise<{ subscription: SubscriptionRow; created: boolean }> {
  checkText(input);
  checkFilter({ groups: input.groups, entityTypes: input.recordTypes });
  if (caller !== "owner" && (input.standing || input.allowReport))
    throw new ValidationError("Only the owner can authorize a standing instruction.");
  if (input.allowReport && !input.standing)
    throw new ValidationError("A report requires a standing instruction.");
  const error = subscriptionConditionError({ ...input, entityTypes: input.recordTypes });
  if (error) throw new ValidationError(error);
  if (input.standing && !input.instructions.trim())
    throw new ValidationError("Supply a standing instruction.");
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
  if (input.stopOnCompletion) {
    if (caller !== "agent" || input.scope !== "record" || input.destination)
      throw new ValidationError("Only a private single-task watch can stop on completion.");
    if (input.groups && !input.groups.includes("progress"))
      throw new ValidationError("Include progress to receive task completion.");
  }
  if (input.taskStatus || input.stopOnCompletion)
    await checkStatusTarget(db, agent.organizationId, input.scope, target.scopeEntityId);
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
        standing: caller === "owner" && input.standing === true,
        allowReport:
          caller === "owner" ? input.standing === true && input.allowReport === true : undefined,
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
      taskStatus: input.taskStatus,
      stopOnCompletion: input.stopOnCompletion ?? false,
      standing: caller === "owner" && input.standing === true,
      allowReport: caller === "owner" && input.standing === true && input.allowReport === true,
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

/** Drops the subscription's queued events. */
async function dropQueued(db: DatabaseExecutor, row: SubscriptionRow, reason: string) {
  if (deliversToInbox(row)) return;
  // Responsible events can share a task session with an independent assignment.
  const queued = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(
      and(
        eq(agentWorkItems.userAgentId, row.userAgentId),
        or(
          and(
            eq(agentWorkItems.source, "subscription_event"),
            sql`${agentWorkItems.sourceRef}->>'subscriptionId'=${row.id}`,
          ),
          and(
            eq(agentSessions.key, sessionKeys.subscription(row.id)),
            inArray(agentWorkItems.source, ["self_wake", "recovery"]),
          ),
        ),
      ),
    );
  await invalidateUnstarted(db, inArray(agentWorkItems.id, queued), reason);
}

/**
 * Applies the supplied changes at once. Only the owner resumes what the owner paused.
 */
export async function updateSubscription(
  db: DatabaseExecutor,
  row: SubscriptionRow,
  changes: SubscriptionChanges,
  caller: AgentWorkCaller,
  now = new Date(),
) {
  checkText(changes);
  checkFilter(changes);
  if (changes.entityTypes !== undefined && row.scope !== "type")
    throw new ValidationError("Only a type subscription has record types.");
  if (
    row.scope === "conversation" &&
    (changes.groups !== undefined || changes.changedFields !== undefined)
  )
    throw new ValidationError(conversationFilterRefused);
  const { paused, destination, threadId, ...fields } = changes;
  if (caller !== "owner" && fields.allowReport !== undefined)
    throw new ValidationError("Only the owner can authorize a report.");
  if (fields.allowReport && !(fields.standing ?? row.standing))
    throw new ValidationError("A report requires a standing instruction.");
  if (
    caller !== "owner" &&
    (fields.standing ||
      (row.standing &&
        Object.values({ ...fields, destination, threadId }).some((value) => value !== undefined)))
  )
    throw new ValidationError("Only the owner can change a standing instruction.");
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
  if (fields.standing === false) values.allowReport = false;
  const next = {
    ...row,
    ...values,
    standing: values.standing ?? row.standing,
    allowReport: values.allowReport ?? row.allowReport,
    instructions: values.instructions ?? row.instructions,
    groups: values.groups ?? row.groups,
    changedFields: values.changedFields ?? row.changedFields,
    taskStatus: fields.taskStatus === undefined ? row.taskStatus : fields.taskStatus,
    entityTypes: values.entityTypes ?? row.entityTypes,
  };
  const instructionChanged =
    next.standing !== row.standing || next.instructions !== row.instructions;
  const error = subscriptionConditionError(next);
  if (error) throw new ValidationError(error);
  if (next.standing && !next.instructions.trim())
    throw new ValidationError("Supply a standing instruction.");
  if (fields.taskStatus)
    await checkStatusTarget(db, row.organizationId, row.scope, row.scopeEntityId);
  const placeChanged =
    next.scopeThreadId !== row.scopeThreadId ||
    next.destinationConversationId !== row.destinationConversationId ||
    next.destinationThreadId !== row.destinationThreadId;
  const filterChanged =
    next.taskStatus !== row.taskStatus ||
    !sameSet(next.groups, row.groups) ||
    !sameSet(next.changedFields, row.changedFields) ||
    !sameSet(next.entityTypes, row.entityTypes);
  const revised = instructionChanged || placeChanged || filterChanged;
  if (revised && fields.allowReport === undefined) values.allowReport = false;
  if (revised || next.allowReport !== row.allowReport) {
    values.revision = row.revision + 1;
    values.stopOnCompletion = false;
  }
  const [updated] = await db
    .update(agentSubscriptions)
    .set(values)
    .where(
      and(
        eq(agentSubscriptions.id, row.id),
        eq(agentSubscriptions.revision, row.revision),
        event ? inStates(agentSubscriptions.status, subscriptionMachine.from(event)) : undefined,
      ),
    )
    .returning();
  if (!updated) throw new ConflictError("The subscription changed. Try again.");
  const optional = !row.standing && row.scope !== "responsible" && row.automaticSlot === null;
  if (updated.revision !== row.revision) await dropQueued(db, updated, "subscription_changed");
  else if (optional && updated.status === "paused" && row.status === "active")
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

/** Deleted messages cannot remain watched roots or report destinations. */
export async function deleteMessageSubscriptions(db: DatabaseExecutor, messageIds: string[]) {
  if (!messageIds.length) return;
  const rows = await db
    .delete(agentSubscriptions)
    .where(
      or(
        inArray(agentSubscriptions.scopeThreadId, messageIds),
        inArray(agentSubscriptions.destinationThreadId, messageIds),
      ),
    )
    .returning();
  for (const row of rows) {
    await dropQueued(db, row, "subscription_deleted");
    changed(db, row);
  }
}

/** Only the report for the task's latest status transition can retire its approved watch. */
export async function retireReportedWatch(
  db: DatabaseExecutor,
  turnId: string,
  userAgentId: string,
  source: Extract<InboxSourceRef, { source: "subscription_event" }>,
) {
  if (!source.revision || !source.activityIds.length) return;
  const s = agentSubscriptions;
  const [retired] = await db
    .delete(s)
    .where(
      and(
        eq(s.id, source.subscriptionId),
        eq(s.userAgentId, userAgentId),
        eq(s.stopOnCompletion, true),
        eq(s.revision, source.revision),
        eq(s.status, "active"),
        eq(s.createdBy, "agent"),
        eq(s.scope, "record"),
        eq(s.standing, false),
        sql`exists (
            select 1 from ${messagingMessages} m
            where m.origin_turn_id=${turnId} and m.deleted_at is null
              and m.author_actor_entity_id=${s.agentActorEntityId}
              and m.conversation_id=${s.destinationConversationId}
          )`,
        sql`exists (
            select 1 from ${tasks} t
            where t.organization_id=${s.organizationId} and t.entity_id=${s.scopeEntityId}
              and t.status='completed'
              and (select a.id from ${entityActivity} a
                where a.organization_id=t.organization_id and a.entity_id=t.entity_id
                  and a.action='status_changed'
                order by a.created_at desc, a.id desc limit 1) = any(${sql.param(source.activityIds)}::uuid[])
          )`,
      ),
    )
    .returning();
  if (!retired) return;
  await dropQueued(db, retired, "subscription_deleted");
  changed(db, retired);
}

/** A subscription of the owner's agent, or AccessDeniedError. */
export async function requireSubscription(
  db: DatabaseExecutor,
  owner: WorkspaceIdentity,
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
