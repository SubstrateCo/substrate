import type { ActivityField, EventGroup } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  conversationFilterRefused,
  conversationKindRefused,
  policyForSubscription,
  subscriptionConditionError,
  subscriptionKindOf,
  subscriptionLimits,
  subscriptionMachine,
  subscriptionModeOf,
  subscriptionTargetIssues,
  type CreatedSubscriptionScope,
  type SubscriptionAction,
  type InboxSourceRef,
  type RecordSubscriptionScope,
  type AgentWorkCaller,
} from "@substrate/contracts/agent-work";
import type { AgentKind } from "@substrate/contracts/agents";
import type { EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import { inTransaction, type DatabaseExecutor } from "../../../core/executor";
import { RepositoryContext } from "../../../core/repository-context";
import { sameStringSet } from "../../../core/values";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entityActivity } from "../../activity/schema";
import { requireThreadRoot, visibleConversations } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { hintAgentWork } from "../hints";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { inStates } from "../machine-sql";
import { resolveAgentDestination } from "../place";
import type { AgentOwner, AgentRef } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { insertSubscription, subscriptionFilter } from "./creation";
import { claimResumedObjectFields } from "./object-bindings";
import { subscriptionPolicySql } from "./policy-sql";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, count, eq, isNull, or, sql, inArray } from "drizzle-orm";

export type SubscriptionRow = typeof agentSubscriptions.$inferSelect;

export type SubscribingAgent = AgentRef & { kind: AgentKind };

/** Inbox subscriptions have a sequence instead of a turn destination. */
export const deliversToInbox = (row: Pick<SubscriptionRow, "destinationConversationId">) =>
  row.destinationConversationId === null;

const noDestination =
  "An external agent's subscription has no destination: its events reach its inbox.";

const ownerPauseRefused =
  "Your owner paused this subscription. Only your owner can resume it; ask them in a reply.";

export interface NewSubscription {
  taskStatus?: TaskStatus;
  stopOnCompletion?: boolean;
  standing?: boolean;
  scope: CreatedSubscriptionScope;
  /** The record of a record scope. For a container scope, a container or any record in it. */
  recordId?: string;
  recordTypes?: EntityType[];
  /** The channel or group of a conversation scope. */
  conversationId?: string;
  /** The watched root message. Left out: the whole conversation. */
  threadId?: string;
  /** For whole-conversation watches: true delivers only top-level root messages, skipping replies. */
  rootMessagesOnly?: boolean;
  /** Left out: every group. A conversation scope takes none. */
  groups?: EventGroup[];
  actions?: SubscriptionAction[];
  changedFields?: ActivityField[];
  instructions: string;
  /** Left out or null: the owner's direct conversation with the agent. */
  destination?: TurnPlace | null;
}

export interface SubscriptionChanges {
  taskStatus?: TaskStatus | null;
  standing?: boolean;
  /** Left out: unchanged. Null: the whole conversation. */
  threadId?: string | null;
  rootMessagesOnly?: boolean;
  groups?: EventGroup[];
  actions?: SubscriptionAction[];
  changedFields?: ActivityField[];
  instructions?: string;
  paused?: boolean;
  destination?: TurnPlace | null;
}

const ownerOf = (agent: AgentOwner): WorkspaceIdentity => ({
  organizationId: agent.organizationId,
  userId: agent.ownerUserId,
});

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

async function checkConditionTarget(
  db: DatabaseExecutor,
  organizationId: string,
  scope: SubscriptionRow["scope"],
  entityId: string | null,
  rowActions: boolean,
) {
  if (!entityId) return;
  const [target] = await db
    .select({ type: entities.entityType })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.entityId, entityId)));
  if (rowActions) {
    if (target?.type !== "table") throw new ValidationError("Choose the table ID for row actions.");
    return;
  }
  if (target?.type !== (scope === "record" ? "task" : "project"))
    throw new ValidationError("Choose a task or a project for a task status condition.");
}

/** The scope record, which the agent's owner must be able to read. A container scope uses the record's container. */
async function scopeEntity(
  db: DatabaseExecutor,
  agent: AgentRef,
  scope: RecordSubscriptionScope,
  recordId: string,
) {
  const reader = RepositoryContext.forRead(db, {
    organizationId: agent.organizationId,
    actorEntityId: agent.agentActorEntityId,
  });
  const [entity] = await db
    .select({ accessEntityId: entities.accessEntityId })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, agent.organizationId),
        eq(entities.entityId, recordId),
        reader.readable(entities.entityId),
      ),
    );
  if (!entity) throw new AccessDeniedError();
  return scope === "container" ? entity.accessEntityId : recordId;
}

async function conversationTarget(
  db: DatabaseExecutor,
  agent: AgentRef,
  conversationId: string,
  threadId: string | null,
  entityTypes: EntityType[] = [],
): Promise<Target> {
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
  if (threadId) await requireThreadRoot(db, conversationId, threadId);
  return {
    scopeEntityId: null,
    scopeConversationId: conversationId,
    scopeThreadId: threadId,
    entityTypes,
  };
}

type Target = Pick<
  SubscriptionRow,
  "scopeEntityId" | "scopeConversationId" | "scopeThreadId" | "entityTypes"
>;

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
  if (scopeEntityId || scopeConversationId) return rows[0];
  return rows.find((row) => sameStringSet(row.entityTypes, target.entityTypes));
}

async function targetOf(
  db: DatabaseExecutor,
  agent: AgentRef,
  input: NewSubscription,
): Promise<Target> {
  const entityTypes = [...new Set(input.recordTypes)];
  if (input.scope === "conversation")
    return conversationTarget(
      db,
      agent,
      input.conversationId!,
      input.threadId ?? null,
      entityTypes,
    );
  const scopeEntityId =
    input.scope === "type" ? null : await scopeEntity(db, agent, input.scope, input.recordId!);
  return { scopeEntityId, scopeConversationId: null, scopeThreadId: null, entityTypes };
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
  if (caller !== "owner" && input.standing)
    throw new ValidationError("Only the owner can authorize a standing instruction.");
  const [issue] = subscriptionTargetIssues(input);
  if (issue) throw new ValidationError(issue.message);
  if (input.standing && !input.instructions.trim())
    throw new ValidationError("Supply a standing instruction.");
  const inbox = agent.kind === "external";
  if (inbox && input.destination) throw new ValidationError(noDestination);
  const target = await targetOf(db, agent, input);
  if (input.taskStatus || input.stopOnCompletion || input.actions?.length)
    await checkConditionTarget(
      db,
      agent.organizationId,
      input.scope,
      target.scopeEntityId,
      !!input.actions?.length,
    );
  const existing = await existingSubscription(db, agent, input.scope, target);
  if (existing?.automaticSlot === null) return { subscription: existing, created: false };
  return inTransaction(db, async (tx) => {
    // All manual inserts and promotions update the same agent before reading its budget.
    const [claimed] = await tx
      .update(userAgents)
      .set({ instructions: sql`${userAgents.instructions}` })
      .where(
        and(
          eq(userAgents.id, agent.userAgentId),
          eq(userAgents.organizationId, agent.organizationId),
        ),
      )
      .returning({ id: userAgents.id });
    if (!claimed) throw new AccessDeniedError();
    return createTargetSubscription(tx, agent, input, caller, now, target, inbox);
  });
}

async function createTargetSubscription(
  db: DatabaseExecutor,
  agent: SubscribingAgent,
  input: NewSubscription,
  caller: AgentWorkCaller,
  now: Date,
  target: Target,
  inbox: boolean,
): Promise<{ subscription: SubscriptionRow; created: boolean }> {
  const existing = await existingSubscription(db, agent, input.scope, target);
  if (existing?.automaticSlot === null) return { subscription: existing, created: false };
  const [held] = await db
    .select({ count: count() })
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.userAgentId, agent.userAgentId),
        subscriptionPolicySql("countsTowardManualLimit"),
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
    hintAgentWork(db, promoted);
    return { subscription: promoted, created: false };
  }
  const row = await insertSubscription(
    db,
    agent,
    {
      scope: input.scope,
      ...target,
      filter: input,
      mode: subscriptionModeOf(input),
      createdBy: caller,
      instructions: input.instructions,
    },
    inbox
      ? undefined
      : await resolveAgentDestination(db, ownerOf(agent), agent.userAgentId, input.destination),
    now,
  );
  if (!row) {
    const raced = await existingSubscription(db, agent, input.scope, target);
    if (!raced) throw new Error("The subscription was not saved.");
    if (raced.automaticSlot !== null) return createSubscription(db, agent, input, caller, now);
    return { subscription: raced, created: false };
  }
  return { subscription: row, created: true };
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
) {
  const created = await insertSubscription(
    db,
    agent,
    { scope: "responsible", createdBy: "system" },
    destination,
    new Date(),
  );
  if (created) return created;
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
            eq(agentWorkItems.subscriptionId, row.id),
          ),
          and(
            eq(agentSessions.subscriptionId, row.id),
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
  ownerAuthorized = false,
) {
  checkText(changes);
  checkFilter(changes);
  if (
    row.scope === "conversation" &&
    (changes.groups !== undefined ||
      changes.changedFields !== undefined ||
      changes.actions !== undefined)
  )
    throw new ValidationError(conversationFilterRefused);
  const { paused, destination, threadId, ...fields } = changes;
  const rowPolicy = policyForSubscription(row);
  const wasStanding = row.mode === "standing";
  const standing = fields.standing ?? wasStanding;
  if (
    caller !== "owner" &&
    !ownerAuthorized &&
    (standing !== wasStanding ||
      (rowPolicy.ownerControlled &&
        [fields.instructions, fields.actions, fields.taskStatus, destination, threadId].some(
          (value) => value !== undefined,
        )))
  )
    throw new ValidationError("Only the owner can change a standing instruction.");
  const values: Partial<typeof agentSubscriptions.$inferInsert> = { updatedAt: now };
  if (fields.instructions !== undefined) values.instructions = fields.instructions;
  if (threadId !== undefined) {
    if (subscriptionKindOf(row) === "thread_follow" && threadId !== row.scopeThreadId)
      throw new ValidationError(
        "An automatic follow watches its original thread. Create a manual subscription to watch another target.",
      );
    if (row.scope !== "conversation")
      throw new ValidationError("Only a conversation subscription can have a threadId.");
    const target = await conversationTarget(db, row, row.scopeConversationId!, threadId);
    const existing = await existingSubscription(db, row, "conversation", target);
    if (existing && existing.id !== row.id)
      throw new ValidationError(
        "You already watch this target. Update its existing subscription instead.",
      );
    values.scopeThreadId = threadId;
  }
  const nextThreadId = threadId !== undefined ? threadId : row.scopeThreadId;
  const filter = subscriptionFilter(fields, row.filter);
  if (filter.rootMessagesOnly && (row.scope !== "conversation" || nextThreadId !== null))
    throw new ValidationError(
      "Only a whole-conversation subscription can filter to root messages.",
    );
  let placeChanged = nextThreadId !== row.scopeThreadId;
  if (destination !== undefined) {
    if (deliversToInbox(row)) throw new ValidationError(noDestination);
    const target = await resolveAgentDestination(db, ownerOf(row), row.userAgentId, destination);
    values.destinationConversationId = target.conversationId;
    values.destinationThreadId = target.threadId;
    placeChanged ||=
      target.conversationId !== row.destinationConversationId ||
      target.threadId !== row.destinationThreadId;
  }
  let event: "pause" | "resume" | null = null;
  if (paused === true && row.status === "active") {
    event = "pause";
    values.status = subscriptionMachine.events.pause.to;
    values.pauseReason = caller;
    values.pausedAt = now;
  }
  if (paused === true && row.status === "paused" && caller === "owner") {
    values.pauseReason = "owner";
    values.pausedAt = now;
  }
  if (paused === false && row.status === "paused") {
    if (caller === "agent" && row.pauseReason === "owner" && !ownerAuthorized)
      throw new ValidationError(ownerPauseRefused);
    event = "resume";
    values.status = subscriptionMachine.events.resume.to;
    values.pauseReason = null;
    values.pausedAt = null;
  }
  const instructions = fields.instructions ?? row.instructions;
  const instructionChanged = standing !== wasStanding || instructions !== row.instructions;
  const error = subscriptionConditionError({
    ...filter,
    scope: row.scope,
    standing,
    entityTypes: row.entityTypes,
  });
  if (error) throw new ValidationError(error);
  if (standing && !instructions.trim()) throw new ValidationError("Supply a standing instruction.");
  if (fields.taskStatus || fields.actions?.length)
    await checkConditionTarget(
      db,
      row.organizationId,
      row.scope,
      row.scopeEntityId,
      !!fields.actions?.length,
    );
  const filterChanged =
    !sameStringSet(filter.actions ?? [], row.filter.actions ?? []) ||
    filter.rootMessagesOnly !== row.filter.rootMessagesOnly ||
    filter.taskStatus !== row.filter.taskStatus ||
    !sameStringSet(filter.groups, row.filter.groups) ||
    !sameStringSet(filter.changedFields, row.filter.changedFields);
  const revised = instructionChanged || placeChanged || filterChanged;
  if (revised) {
    values.revision = row.revision + 1;
    values.mode = standing ? "standing" : "observation";
  } else if (event === "resume" && row.scope !== "conversation" && row.scope !== "responsible") {
    await claimResumedObjectFields(db, row);
  }
  if (filterChanged || fields.groups || fields.changedFields) values.filter = filter;
  const [updated] = await db
    .update(agentSubscriptions)
    .set(values)
    .where(
      and(
        eq(agentSubscriptions.id, row.id),
        eq(agentSubscriptions.revision, row.revision),
        sql`${agentSubscriptions.pausedAt} is not distinct from ${row.pausedAt?.toISOString() ?? null}::timestamptz`,
        event ? inStates(agentSubscriptions.status, subscriptionMachine.from(event)) : undefined,
      ),
    )
    .returning();
  if (!updated) throw new ConflictError("The subscription changed. Try again.");
  if (updated.revision !== row.revision) await dropQueued(db, updated, "subscription_changed");
  else if (rowPolicy.optionalObservation && updated.status === "paused" && row.status === "active")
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
          eq(agentSessions.subscriptionId, updated.id),
        ),
      );
  hintAgentWork(db, updated);
  return updated;
}

/**
 * Deletes the subscription and drops its queued events. Work it already did stays, and so do the
 * inbox items it made.
 */
export async function deleteSubscription(db: DatabaseExecutor, row: SubscriptionRow) {
  await dropQueued(db, row, "subscription_deleted");
  await db.delete(agentSubscriptions).where(eq(agentSubscriptions.id, row.id));
  hintAgentWork(db, row);
}

async function cleanUpDeletedSubscriptions(db: DatabaseExecutor, rows: SubscriptionRow[]) {
  for (const row of rows) {
    await dropQueued(db, row, "subscription_deleted");
    hintAgentWork(db, row);
  }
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
  await cleanUpDeletedSubscriptions(db, rows);
}

/** Only the report for the task's latest status transition can retire its approved watch. */
export async function retireReportedWatch(
  db: DatabaseExecutor,
  turn: { id: string; organizationId: string; userAgentId: string },
  source: Extract<InboxSourceRef, { source: "subscription_event" }>,
) {
  if (!source.revision || !source.activityIds.length) return;
  const tasks = workspaceTasks(turn.organizationId);
  const s = agentSubscriptions;
  const retired = await db
    .delete(s)
    .where(
      and(
        eq(s.id, source.subscriptionId),
        eq(s.organizationId, turn.organizationId),
        eq(s.userAgentId, turn.userAgentId),
        eq(s.mode, "completion_watch"),
        eq(s.revision, source.revision),
        eq(s.status, "active"),
        eq(s.scope, "record"),
        sql`exists (
            select 1 from ${messagingMessages} m
            where m.origin_turn_id=${turn.id} and m.deleted_at is null
              and m.author_actor_entity_id=${s.agentActorEntityId}
              and m.conversation_id=${s.destinationConversationId}
              and (m.thread_id is not distinct from ${s.destinationThreadId}
                or m.id=${s.destinationThreadId})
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
  await cleanUpDeletedSubscriptions(db, retired);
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
