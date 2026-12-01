import { eventGroups, type ActivityField, type EventGroup } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  agentSubscriptionLevels,
  sessionKeys,
  subscriptionLevelAtLeast,
  subscriptionLimits,
  subscriptionMachine,
  type SubscriptionLevel,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { effectsFor } from "../../../core/effects";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { createMessagingService } from "../../messaging/service";
import { setItemStatus } from "../items";
import { inStates } from "../machine-sql";
import { requirePlace } from "../place";
import type { AgentRef } from "../sessions";
import { agentSessions } from "../sessions.schema";
import { agentWorkItems } from "../work-items.schema";
import { pairKey, readablePairs } from "./access";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, count, eq, ne } from "drizzle-orm";

export type SubscriptionRow = typeof agentSubscriptions.$inferSelect;

/** Who asks for a change. Only the owner raises a level or includes other agents' changes. */
export type SubscriptionCaller = "agent" | "owner";

type Owner = Pick<SessionIdentity, "organizationId" | "userId">;

export const levelRaiseRefused =
  "Only your owner can raise a subscription's level. Ask them in a reply if this subscription needs more.";
export const includeAgentsRefused =
  "Only your owner can include changes made by other agents. Ask them in a reply if you need it.";
const ownerPauseRefused =
  "Your owner paused this subscription. Only your owner can resume it; ask them in a reply.";

export interface NewSubscription {
  scope: "record" | "container" | "type";
  /** The record of a record scope. For a container scope, a container or any record in it. */
  recordId?: string;
  recordTypes?: EntityType[];
  /** Left out: every group. */
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  includeAgents?: boolean;
  /** Left out: report. */
  level?: SubscriptionLevel;
  instructions: string;
  /** Left out or null: the owner's direct conversation with the agent. */
  destination?: TurnPlace | null;
}

export interface SubscriptionChanges {
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  entityTypes?: EntityType[];
  includeAgents?: boolean;
  level?: SubscriptionLevel;
  instructions?: string;
  notes?: string;
  paused?: boolean;
  destination?: TurnPlace | null;
}

const ownerOf = (agent: Pick<AgentRef, "organizationId" | "ownerUserId">): Owner => ({
  organizationId: agent.organizationId,
  userId: agent.ownerUserId,
});

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value) => right.includes(value));

function changed(db: DatabaseExecutor, row: Pick<SubscriptionRow, "ownerUserId">) {
  effectsFor(db).hint({ audience: realtimeKeys.user(row.ownerUserId), domain: "agent-work" });
}

function checkText(input: { instructions?: string; notes?: string }) {
  if (
    input.instructions !== undefined &&
    input.instructions.length > subscriptionLimits.instructions
  )
    throw new ValidationError(
      `Keep instructions to ${subscriptionLimits.instructions} characters or fewer.`,
    );
  if (input.notes !== undefined && input.notes.length > subscriptionLimits.notes)
    throw new ValidationError(`Keep notes to ${subscriptionLimits.notes} characters or fewer.`);
}

function checkFilter(input: { groups?: EventGroup[]; entityTypes?: EntityType[] }) {
  if (input.groups !== undefined && !input.groups.length)
    throw new ValidationError("Choose at least one kind of event.");
  if (input.entityTypes !== undefined && !input.entityTypes.length)
    throw new ValidationError("Choose at least one record type.");
}

function checkAuthority(
  caller: SubscriptionCaller,
  input: { level?: SubscriptionLevel; includeAgents?: boolean },
  current: Pick<SubscriptionRow, "level" | "includeAgents"> | null,
) {
  if (caller === "owner") return;
  const { level, includeAgents } = input;
  if (level !== undefined) {
    const raised = current
      ? !subscriptionLevelAtLeast(current.level, level)
      : !agentSubscriptionLevels.some((allowed) => allowed === level);
    if (raised) throw new ValidationError(levelRaiseRefused);
  }
  if (includeAgents && !current?.includeAgents) throw new ValidationError(includeAgentsRefused);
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

async function existingSubscription(
  db: DatabaseExecutor,
  agent: AgentRef,
  scope: NewSubscription["scope"],
  scopeEntityId: string | null,
  recordTypes: EntityType[],
) {
  const rows = await db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.organizationId, agent.organizationId),
        eq(agentSubscriptions.userAgentId, agent.userAgentId),
        eq(agentSubscriptions.scope, scope),
        scopeEntityId ? eq(agentSubscriptions.scopeEntityId, scopeEntityId) : undefined,
      ),
    );
  return rows.find((row) => scopeEntityId || sameSet(row.entityTypes, recordTypes));
}

/**
 * Creates a subscription, active at once. A subscription with the same agent, scope and target
 * already exists: returns it unchanged, with created false.
 */
export async function createSubscription(
  db: DatabaseExecutor,
  agent: AgentRef,
  input: NewSubscription,
  caller: SubscriptionCaller,
  now = new Date(),
): Promise<{ subscription: SubscriptionRow; created: boolean }> {
  checkText(input);
  checkFilter({ groups: input.groups, entityTypes: input.recordTypes });
  checkAuthority(caller, input, null);
  const needsRecord = input.scope !== "type";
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
  const scopeEntityId =
    input.scope === "type" ? null : await scopeEntity(db, agent, input.scope, input.recordId!);
  const recordTypes = [...new Set(input.recordTypes ?? [])];
  const existing = await existingSubscription(db, agent, input.scope, scopeEntityId, recordTypes);
  if (existing) return { subscription: existing, created: false };
  const [held] = await db
    .select({ count: count() })
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.userAgentId, agent.userAgentId),
        ne(agentSubscriptions.scope, "responsible"),
      ),
    );
  if ((held?.count ?? 0) >= subscriptionLimits.perAgent)
    throw new ValidationError(
      `An agent has at most ${subscriptionLimits.perAgent} subscriptions. Remove one first.`,
    );
  const destination = await destinationOf(db, agent, input.destination);
  const [row] = await db
    .insert(agentSubscriptions)
    .values({
      organizationId: agent.organizationId,
      userAgentId: agent.userAgentId,
      agentActorEntityId: agent.agentActorEntityId,
      ownerUserId: agent.ownerUserId,
      scope: input.scope,
      scopeEntityId,
      entityTypes: recordTypes,
      groups: [...new Set(input.groups ?? eventGroups)],
      changedFields: [...new Set(input.changedFields ?? [])],
      includeAgents: input.includeAgents ?? false,
      level: input.level ?? "report",
      status: "active",
      createdBy: caller,
      instructions: input.instructions,
      destinationConversationId: destination.conversationId,
      destinationThreadId: destination.threadId,
      noiseSince: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    // A concurrent call created the same subscription.
    const raced = await existingSubscription(db, agent, input.scope, scopeEntityId, recordTypes);
    if (!raced) throw new Error("The subscription was not saved.");
    return { subscription: raced, created: false };
  }
  changed(db, row);
  return { subscription: row, created: true };
}

/**
 * The system subscription to the records the agent is responsible for. It is created on first
 * use, and only when the owner's direct conversation with the agent exists: a record write never
 * opens a conversation.
 */
export async function ensureResponsibleSubscription(
  db: DatabaseExecutor,
  agent: AgentRef,
  destination: TurnPlace,
  now = new Date(),
) {
  await db
    .insert(agentSubscriptions)
    .values({
      organizationId: agent.organizationId,
      userAgentId: agent.userAgentId,
      agentActorEntityId: agent.agentActorEntityId,
      ownerUserId: agent.ownerUserId,
      scope: "responsible",
      groups: [...eventGroups],
      level: "report",
      status: "active",
      createdBy: "system",
      destinationConversationId: destination.conversationId,
      destinationThreadId: destination.threadId,
      noiseSince: now,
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
  const pending = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(
      and(
        eq(agentSessions.userAgentId, row.userAgentId),
        eq(agentSessions.key, sessionKeys.subscription(row.id)),
        eq(agentWorkItems.source, "subscription_event"),
        eq(agentWorkItems.status, "pending"),
      ),
    );
  await setItemStatus(
    db,
    pending.map((item) => item.id),
    "drop",
    { reason },
  );
}

/**
 * Applies the supplied changes at once. The agent may lower its level, never raise it, and only
 * the owner includes other agents' changes or resumes what the owner paused.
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
  const { paused, destination, ...fields } = changes;
  const values: Partial<typeof agentSubscriptions.$inferInsert> = { ...fields, updatedAt: now };
  if (fields.groups) values.groups = [...new Set(fields.groups)];
  if (fields.changedFields) values.changedFields = [...new Set(fields.changedFields)];
  if (fields.entityTypes) values.entityTypes = [...new Set(fields.entityTypes)];
  if (fields.level !== undefined && fields.level !== row.level) values.noiseSince = now;
  if (destination !== undefined) {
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
    values.noiseSince = now;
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
  if (values.destinationConversationId)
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

/** Deletes the subscription and drops its queued events. Work it already did stays. */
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
