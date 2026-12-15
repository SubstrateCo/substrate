import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  parseSessionKey,
  liveTurnStatuses,
  sessionKeys,
  subscriptionEarliestStart,
  subscriptionLimits,
  wakeDedupeKeys,
  type InboxSource,
  type InboxSourceRef,
  type RequestInboxSource,
  type SubscriptionScope,
  type SubscriptionStatus,
  type TurnStatus,
} from "@substrate/contracts/agent-work";
import type { AgentTriggerKind } from "@substrate/contracts/agents";
import type { TurnKind } from "@substrate/contracts/harness-runtime";
import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";
import { recordTypes, type EntityType, type RecordType } from "@substrate/contracts/records";

import { billingFactColumns, billingFacts, billingOpen } from "../../../core/billing/access";
import { organizationBilling } from "../../../core/billing/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { organization } from "../../../core/organizations/schema";
import { homeDeviceOf } from "../device/home";
import {
  enqueueEffect,
  openStatuses,
  setItemStatusEffect,
  subscriptionEventIds,
  type ItemRow,
  type SubscriptionBatch,
} from "../queue/items";
import { ensureSessionEffect, type AgentRef, type EnsureSessionInput } from "../queue/sessions";
import { agentWorkItems } from "../queue/work-items.schema";
import { ensureThreadFollowEffect } from "../subscriptions/automatic";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step, type WorkFailure } from "../workflow";
import { openCollaboration } from "./collaboration";
import { messageInputsEffect, recordInputsEffect, requestPlace } from "./facts";
import { wakeKind, wakeSessionKey } from "./wake-kind";
import { and, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";
import { createHash } from "node:crypto";

const passiveWindowMs = 10 * 60_000;
const passiveBatchBudget = 20;

export type MessageTrigger = {
  type: "message";
  overhead?: { tokens: number; elapsedMs: number };
  /** Resolved by server-side thread addressing, never supplied by the sender. */
  implicitActorId?: string;
  inferred?: boolean;
  continuation?: boolean;
  organizationId: string;
  author: { kind: "human"; userId: string } | { kind: "agent"; actorEntityId: string };
  message: {
    id: string;
    conversationId: string;
    threadId: string | null;
    replyToMessageId?: string | null;
    requestId?: string | null;
    body: string;
    createdAt: Date;
    originTurnId?: string | null;
  };
  conversationKind: ConversationKind;
};

export type RequestTrigger = {
  type: "request";
  source: RequestInboxSource;
  request: {
    id: string;
    turnId?: string;
    organizationId: string;
    userAgentId: string;
    agentActorEntityId: string;
    ownerUserId: string;
    sessionKey: string;
    anchorMessageId: string | null;
    conversationId: string | null;
  };
};

type RoutineTrigger = {
  type: "routine";
  agent: AgentRef;
  routine: { id: string; revision: number; prompt: string; destination: TurnPlace };
  scheduledAt: string;
};

type ExistingSession = { id: string; key: string } & AgentRef;

export type HostTrigger = {
  type: "host";
  deviceId: string | null;
  session: ExistingSession;
  body: string;
} & (
  | { source: "epoch"; fromEpoch: number }
  | { source: "recovery"; turn: { id: string; attempt: number } }
);

/** A wake the agent set for itself in a live turn. It runs in that turn's session at `at`. */
type WakeTrigger = {
  type: "wake";
  session: ExistingSession;
  requestId: string;
  setInTurnId: string;
  note: string;
  at: Date;
};

/**
 * A change that made an actor responsible for a record, such as an assignment. The activity event
 * names the change; changedBy is who made it.
 */
export type RecordTrigger = {
  type: "record";
  organizationId: string;
  entity: { id: string; type: EntityType };
  activityId: string;
  changedBy: { kind: "human"; userId: string } | { kind: "agent"; actorEntityId: string };
  originTurnId?: string;
  /** The agent the record now names as responsible. */
  responsible: AdmissionAgent;
};

/** Record events or discussion messages that matched one of the agent's subscriptions. */
export type SubscriptionTrigger = {
  type: "subscription";
  addressed?: boolean;
  newRequest?: boolean;
  originTurnId?: string;
  responsibleTaskId?: string;
  observationSuppressed?: boolean;
  subscription: AgentRef & {
    id: string;
    automaticSlot?: number | null;
    revision?: number;
    scope: SubscriptionScope;
    status: SubscriptionStatus;
    destination: TurnPlace;
    burstFullAt: Date | null;
  };
  activityIds: string[];
  messageIds: string[];
  thread?: { id: string; root: boolean };
  /** The agent-to-agent hops that led to the events. 0: a person wrote them. */
  agentHops: number;
};

/** A setup or weekly review of the agent's subscriptions, in the owner's DM with the agent. */
type ReviewTrigger = {
  type: "review";
  agent: AgentRef;
  reason: Extract<InboxSourceRef, { source: "subscription_review" }>["reason"];
  period: string;
  place: TurnPlace;
  body: string;
};

export type AdmissionTrigger =
  | ReflectTrigger
  | MessageTrigger
  | RequestTrigger
  | RoutineTrigger
  | HostTrigger
  | RecordTrigger
  | WakeTrigger
  | SubscriptionTrigger
  | ReviewTrigger;

type ReflectTrigger = {
  type: "reflect";
  agent: AgentRef;
  deviceId: string;
  through: string;
};

export type AdmissionAgent = {
  actorId: string;
  organizationId: string;
  userAgentId: string;
  ownerUserId: string;
};

export type ThreadTurnFacts = {
  id: string;
  kind: TurnKind;
  status: TurnStatus;
  handoff: boolean;
  since: Date;
  passiveBatches: number;
};

export type MessageFacts = {
  peerMention?: boolean;
  delegation?: { ownerUserId: string; rootId: string; senderTurnId: string } | null;
  addressing?: "blocked" | "decide";
  agent: AdmissionAgent;
  mentioned: boolean;
  disabled: readonly AgentTriggerKind[];
  threadTurn: ThreadTurnFacts | null;
};

/**
 * `locked`: the agent's workspace is locked until its owner pays, so it admits no work. `admit`
 * always sets it.
 */
export type AdmissionInput = { locked?: boolean } & (
  | {
      type: "reflect";
      trigger: ReflectTrigger;
      facts: { homeDeviceId: string | null; pending: boolean; covered: boolean; previous: number };
    }
  | { type: "message"; trigger: MessageTrigger; facts: MessageFacts }
  | { type: "request"; trigger: RequestTrigger; facts: { place: TurnPlace | null } }
  | { type: "routine"; trigger: RoutineTrigger }
  | { type: "host"; trigger: HostTrigger; facts: { homeDeviceId: string | null } }
  | { type: "wake"; trigger: WakeTrigger }
  | { type: "review"; trigger: ReviewTrigger }
  | { type: "subscription"; trigger: SubscriptionTrigger }
  | {
      type: "record";
      trigger: RecordTrigger;
      /** The agent now responsible for the record, and its DM with its owner. */
      facts: {
        agent: AdmissionAgent;
        place: TurnPlace | null;
        delegation?: MessageFacts["delegation"];
      };
    }
);

type AdmissionDenial =
  | "pending_address"
  | "blocked_address"
  | "own_message"
  | "own_change"
  | "agent_author"
  | "not_owner"
  | "not_triggered"
  | "invalid_session"
  | "not_homed"
  | "not_active"
  | "hop_limit"
  | "billing_required";

export type AdmissionDecision =
  | { type: "check_thread_follow" }
  | { type: "deny"; reason: AdmissionDenial }
  | {
      type: "admit";
      source: InboxSource;
      sourceRef: InboxSourceRef;
      session: EnsureSessionInput;
      dedupeKey: string;
      body: string | null;
      /** When the item becomes claimable. Left out: now. */
      availableAt?: Date;
      /** Matched events join the session's pending item; no turn starts before earliestStart. */
      batch?: SubscriptionBatch;
    };

function messageKind(trigger: MessageTrigger, facts: MessageFacts) {
  return wakeKind({
    mentioned: facts.mentioned,
    directMessage: isDirectConversation(trigger.conversationKind),
    disabled: facts.disabled,
  });
}

const passiveStatuses: readonly TurnStatus[] = ["assigned", "running", "waiting"];

function threadContext(
  trigger: MessageTrigger,
  facts: MessageFacts,
): Extract<AdmissionDecision, { type: "admit" }> | null {
  const { message } = trigger;
  const turn = facts.threadTurn;
  if (!message.threadId || isDirectConversation(trigger.conversationKind) || !turn) return null;
  const joins =
    turn.kind === "interactive" &&
    !turn.handoff &&
    passiveStatuses.includes(turn.status) &&
    !facts.disabled.includes("thread_reply") &&
    turn.passiveBatches < passiveBatchBudget &&
    message.createdAt.getTime() - turn.since.getTime() < passiveWindowMs;
  if (!joins) return null;
  return {
    type: "admit",
    source: "thread_context",
    sourceRef: {
      source: "thread_context",
      messageIds: [message.id],
      targetTurnId: turn.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
    },
    session: {
      key: sessionKeys.thread(message.threadId),
      kind: "thread",
      origin: { conversationId: message.conversationId, threadId: message.threadId },
    },
    dedupeKey: wakeDedupeKeys.threadContext(turn.id, message.id),
    body: null,
  };
}

function decideMessage(trigger: MessageTrigger, facts: MessageFacts): AdmissionDecision {
  if (facts.addressing)
    return {
      type: "deny",
      reason: facts.addressing === "decide" ? "pending_address" : "blocked_address",
    };
  const { author, message, conversationKind } = trigger;
  if (author.kind === "agent" && author.actorEntityId === facts.agent.actorId)
    return { type: "deny", reason: "own_message" };
  if (
    author.kind === "agent" &&
    facts.mentioned &&
    facts.delegation?.ownerUserId === facts.agent.ownerUserId
  ) {
    return {
      type: "admit",
      source: "agent_message",
      sourceRef: {
        source: "agent_message",
        ...(trigger.inferred && { reason: "inferred" as const, overhead: trigger.overhead }),
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
        senderTurnId: facts.delegation.senderTurnId,
      },
      session: {
        key: wakeSessionKey(conversationKind, message),
        kind: isDirectConversation(conversationKind) ? "dm" : "thread",
        origin: {
          conversationId: message.conversationId,
          threadId: message.threadId ?? message.id,
        },
      },
      dedupeKey: wakeDedupeKeys.message(message.id),
      body: null,
    };
  }
  // A different owner's agent can only be asked through its own thread follow.
  if (author.kind === "agent" && facts.peerMention) return { type: "check_thread_follow" };
  const kind =
    author.kind === "human" && author.userId === facts.agent.ownerUserId
      ? messageKind(trigger, facts)
      : undefined;
  if (kind) {
    const key = wakeSessionKey(conversationKind, message);
    const reason = kind === "mention" ? "mention" : "direct_message";
    return {
      type: "admit",
      source: "owner_message",
      sourceRef: {
        source: "owner_message",
        overhead: trigger.overhead,
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
        reason: trigger.inferred ? "inferred" : reason,
      },
      session: {
        key,
        kind: isDirectConversation(conversationKind) ? "dm" : "thread",
        origin: {
          conversationId: message.conversationId,
          threadId: message.threadId ?? message.id,
        },
      },
      dedupeKey: wakeDedupeKeys.message(message.id),
      body: null,
    };
  }
  const passive = threadContext(trigger, facts);
  if (passive) return passive;
  if (author.kind === "agent") return { type: "deny", reason: "agent_author" };
  return {
    type: "deny",
    reason: author.userId === facts.agent.ownerUserId ? "not_triggered" : "not_owner",
  };
}

/**
 * Owner assignments and live same-owner delegation start work. Agent assignments remain in the
 * shared collaboration chain; the assignee reports in its owner's DM.
 */
function decideRecord(
  trigger: RecordTrigger,
  facts: Extract<AdmissionInput, { type: "record" }>["facts"],
): AdmissionDecision {
  const { changedBy, entity } = trigger;
  if (changedBy.kind === "agent" && changedBy.actorEntityId === facts.agent.actorId)
    return { type: "deny", reason: "own_change" };
  const delegated =
    changedBy.kind === "agent" &&
    entity.type === "task" &&
    facts.delegation?.ownerUserId === facts.agent.ownerUserId;
  if (changedBy.kind === "agent" && !delegated)
    return {
      type: "deny",
      reason: "agent_author",
    };
  if (changedBy.kind === "human" && changedBy.userId !== facts.agent.ownerUserId)
    return { type: "deny", reason: "not_owner" };
  if (!facts.place) return { type: "deny", reason: "invalid_session" };
  const record: RecordType = recordTypes[entity.type];
  const role = record.responsible?.label.toLowerCase() ?? "responsible actor";
  return {
    type: "admit",
    source: "record_event",
    sourceRef: { source: "record_event", entityId: entity.id, activityId: trigger.activityId },
    session:
      entity.type === "task"
        ? {
            key: sessionKeys.task(entity.id),
            kind: "task",
            origin: facts.place,
            destination: facts.place,
          }
        : { key: sessionKeys.dm(facts.place.conversationId), kind: "dm", origin: facts.place },
    dedupeKey: wakeDedupeKeys.recordEvent(entity.id, trigger.activityId),
    body: `${delegated ? "An agent of your owner" : "Your owner"} made you the ${role} of ${record.label.toLowerCase()} ${entity.id}.`,
  };
}

function decideRequest(trigger: RequestTrigger, place: TurnPlace | null): AdmissionDecision {
  const { request, source } = trigger;
  const key = parseSessionKey(request.sessionKey);
  if (!key) return { type: "deny", reason: "invalid_session" };
  return {
    type: "admit",
    source,
    sourceRef: { source, requestId: request.id, anchorMessageId: request.anchorMessageId },
    session: { key: request.sessionKey, kind: key.kind, origin: place },
    dedupeKey:
      source === "answer" ? wakeDedupeKeys.answer(request.id) : wakeDedupeKeys.approval(request.id),
    body: null,
  };
}

/**
 * Matched events wake the agent in the subscription's own session. The item names events by ID
 * only; the server builds its text on delivery, from what the owner can read then.
 */
function decideSubscription(trigger: SubscriptionTrigger): AdmissionDecision {
  const { subscription } = trigger;
  if (trigger.observationSuppressed) return { type: "deny", reason: "not_triggered" };
  if (subscription.status !== "active") return { type: "deny", reason: "not_active" };
  const first = trigger.activityIds[0] ?? trigger.messageIds[0];
  if (!first) return { type: "deny", reason: "not_triggered" };
  // Agents that hear each other could wake each other without end.
  if (trigger.agentHops > subscriptionLimits.agentHops)
    return { type: "deny", reason: "hop_limit" };
  const listed = subscriptionEventIds(
    { activityIds: [], messageIds: [], more: 0 },
    { activityIds: trigger.activityIds, messageIds: trigger.messageIds },
  );
  const sourceRef: Extract<InboxSourceRef, { source: "subscription_event" }> = {
    source: "subscription_event",
    subscriptionId: subscription.id,
    revision: subscription.revision,
    ...listed,
  };
  if (trigger.thread) sourceRef.thread = trigger.thread;
  return {
    type: "admit",
    source: "subscription_event",
    sourceRef,
    session: trigger.responsibleTaskId
      ? {
          key: sessionKeys.task(trigger.responsibleTaskId),
          kind: "task",
          origin: subscription.destination,
          destination: subscription.destination,
        }
      : {
          key: sessionKeys.subscription(subscription.id),
          kind: "subscription",
          destination: subscription.destination,
        },
    dedupeKey: wakeDedupeKeys.subscriptionEvent(
      subscription.id,
      trigger.responsibleTaskId ? `${first}:${trigger.responsibleTaskId}` : first,
    ),
    body: null,
    batch: {
      addressed: trigger.addressed,
      earliestStart: subscriptionEarliestStart(subscription.scope, subscription.burstFullAt),
      agentHops: trigger.agentHops,
    },
  };
}

function existingSession(session: ExistingSession): EnsureSessionInput | null {
  const key = parseSessionKey(session.key);
  if (!key) return null;
  return { key: session.key, kind: key.kind };
}

export function decideAdmission(input: AdmissionInput): AdmissionDecision {
  if (input.locked) return { type: "deny", reason: "billing_required" };
  switch (input.type) {
    case "reflect": {
      const { trigger, facts } = input;
      if (facts.homeDeviceId !== trigger.deviceId) return { type: "deny", reason: "not_homed" };
      if (facts.pending || facts.covered) return { type: "deny", reason: "not_active" };
      const workspace = createHash("sha256").update(trigger.agent.organizationId).digest("hex");
      const key = wakeDedupeKeys.reflect(`${workspace}:${trigger.through}`);
      return {
        type: "admit",
        source: "reflect",
        sourceRef: { source: "reflect", through: trigger.through },
        session: { key: sessionKeys.memory(trigger.agent.userAgentId), kind: "memory" },
        dedupeKey: facts.previous === 0 ? key : `${key}:retry:${facts.previous}`,
        body: null,
      };
    }
    case "message":
      return decideMessage(input.trigger, input.facts);
    case "request":
      return decideRequest(input.trigger, input.facts.place);
    case "record":
      return decideRecord(input.trigger, input.facts);
    case "subscription":
      return decideSubscription(input.trigger);
    case "review": {
      const { trigger } = input;
      return {
        type: "admit",
        source: "subscription_review",
        sourceRef: {
          source: "subscription_review",
          reason: trigger.reason,
          period: trigger.period,
        },
        session: {
          key: sessionKeys.dm(trigger.place.conversationId),
          kind: "dm",
          origin: trigger.place,
        },
        dedupeKey: wakeDedupeKeys.subscriptionReview(trigger.place.conversationId, trigger.period),
        body: trigger.body,
      };
    }
    case "routine": {
      const { routine, scheduledAt } = input.trigger;
      return {
        type: "admit",
        source: "routine",
        sourceRef: {
          source: "routine",
          routineId: routine.id,
          revision: routine.revision,
          scheduledAt,
        },
        session: {
          key: sessionKeys.routine(routine.id),
          kind: "routine",
          destination: routine.destination,
        },
        dedupeKey: wakeDedupeKeys.routine(routine.id, routine.revision, scheduledAt),
        body: routine.prompt,
      };
    }
    case "wake": {
      const { trigger } = input;
      const session = existingSession(trigger.session);
      if (!session || session.kind === "memory") return { type: "deny", reason: "invalid_session" };
      return {
        type: "admit",
        source: "self_wake",
        sourceRef: { source: "self_wake", setInTurnId: trigger.setInTurnId },
        session,
        dedupeKey: wakeDedupeKeys.selfWake(trigger.requestId),
        body: trigger.note,
        availableAt: trigger.at,
      };
    }
    case "host": {
      const { trigger, facts } = input;
      if (trigger.deviceId !== null && facts.homeDeviceId !== trigger.deviceId)
        return { type: "deny", reason: "not_homed" };
      const session = existingSession(trigger.session);
      if (!session || session.kind === "memory") return { type: "deny", reason: "invalid_session" };
      return trigger.source === "epoch"
        ? {
            type: "admit",
            source: "epoch",
            sourceRef: { source: "epoch", fromEpoch: trigger.fromEpoch },
            session,
            dedupeKey: wakeDedupeKeys.epoch(trigger.session.id, trigger.fromEpoch),
            body: trigger.body,
          }
        : {
            type: "admit",
            source: "recovery",
            sourceRef: { source: "recovery", turnId: trigger.turn.id },
            session,
            dedupeKey: wakeDedupeKeys.recovery(trigger.turn.id, trigger.turn.attempt),
            body: trigger.body,
          };
    }
  }
}

const agentOf = (agent: {
  organizationId: string;
  userAgentId: string;
  ownerUserId: string;
  actorId?: string;
  agentActorEntityId?: string;
}): AgentRef => ({
  organizationId: agent.organizationId,
  userAgentId: agent.userAgentId,
  ownerUserId: agent.ownerUserId,
  agentActorEntityId: agent.agentActorEntityId ?? agent.actorId!,
});

const inputsFor = Effect.fn("inputsFor")(function* (
  db: DatabaseExecutor,
  trigger: AdmissionTrigger,
): Effect.fn.Return<{ agent: AgentRef; input: AdmissionInput }[], WorkFailure> {
  switch (trigger.type) {
    case "reflect": {
      const homeDeviceId = yield* step(() => homeDeviceOf(db, trigger.agent.userAgentId));
      const previous = yield* step(() =>
        db
          .select({ item: agentWorkItems, turnStatus: agentTurns.status })
          .from(agentWorkItems)
          .leftJoin(agentTurns, eq(agentTurns.id, agentWorkItems.turnId))
          .where(
            and(
              eq(agentWorkItems.organizationId, trigger.agent.organizationId),
              eq(agentWorkItems.userAgentId, trigger.agent.userAgentId),
              eq(agentWorkItems.source, "reflect"),
            ),
          ),
      );
      return [
        {
          agent: trigger.agent,
          input: {
            type: "reflect",
            trigger,
            facts: {
              homeDeviceId,
              pending: previous.some(
                ({ item, turnStatus }) =>
                  openStatuses.includes(item.status) ||
                  (turnStatus !== null && liveTurnStatuses.includes(turnStatus)),
              ),
              covered: previous.some(
                ({ item, turnStatus }) =>
                  item.sourceRef.source === "reflect" &&
                  item.sourceRef.through === trigger.through &&
                  turnStatus === "completed",
              ),
              previous: previous.filter(
                ({ item }) =>
                  item.sourceRef.source === "reflect" && item.sourceRef.through === trigger.through,
              ).length,
            },
          },
        },
      ];
    }
    case "message":
      return (yield* messageInputsEffect(db, trigger)).map((input) => ({
        agent: agentOf(input.facts.agent),
        input,
      }));
    case "request":
      return [
        {
          agent: agentOf(trigger.request),
          input: { type: "request", trigger, facts: { place: requestPlace(trigger) } },
        },
      ];
    case "routine":
      return [{ agent: trigger.agent, input: { type: "routine", trigger } }];
    case "wake":
      return [{ agent: agentOf(trigger.session), input: { type: "wake", trigger } }];
    case "review":
      return [{ agent: trigger.agent, input: { type: "review", trigger } }];
    case "subscription":
      return [{ agent: agentOf(trigger.subscription), input: { type: "subscription", trigger } }];
    case "record":
      return (yield* recordInputsEffect(db, trigger)).map((input) => ({
        agent: agentOf(input.facts.agent),
        input,
      }));
    case "host": {
      const homeDeviceId = yield* step(() => homeDeviceOf(db, trigger.session.userAgentId));
      return [
        {
          agent: agentOf(trigger.session),
          input: { type: "host", trigger, facts: { homeDeviceId } },
        },
      ];
    }
  }
});

const supersedeOlderTicks = Effect.fn("supersedeOlderTicks")(function* (
  db: DatabaseExecutor,
  item: ItemRow,
) {
  const weekly =
    item.sourceRef.source === "subscription_review" && item.sourceRef.reason === "weekly";
  if (item.source !== "routine" && !weekly) return;
  const older = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sessionId, item.sessionId),
          eq(agentWorkItems.source, item.source),
          weekly ? sql`${agentWorkItems.sourceRef}->>'reason' = 'weekly'` : undefined,
          eq(agentWorkItems.status, "pending"),
          ne(agentWorkItems.id, item.id),
        ),
      ),
  );
  yield* setItemStatusEffect(
    db,
    older.map((row) => row.id),
    "supersede",
  );
});

/** Whether a workspace is locked, read once per workspace and admission. */
function workspaceLocks(db: DatabaseExecutor, now: Date) {
  const known = new Map<string, Effect.Effect<boolean, WorkFailure>>();
  return Effect.fn("workspaceLocked")(function* (organizationId: string) {
    let locked = known.get(organizationId);
    if (!locked) {
      locked = yield* Effect.cached(
        step(() =>
          db
            .select({ billing: billingFactColumns, createdAt: organization.createdAt })
            .from(organization)
            .leftJoin(organizationBilling, eq(organizationBilling.organizationId, organization.id))
            .where(eq(organization.id, organizationId)),
        ).pipe(
          Effect.map(
            ([row]) => !billingOpen(billingFacts(row?.billing ?? null, row?.createdAt), now),
          ),
        ),
      );
      known.set(organizationId, locked);
    }
    return yield* locked;
  });
}

export function lockedWorkspaces(db: DatabaseExecutor, now: Date) {
  const locked = workspaceLocks(db, now);
  return (organizationId: string) => runWorkflow(locked(organizationId));
}

function continuationThread(trigger: AdmissionTrigger) {
  if (trigger.type === "message" && trigger.continuation && trigger.author.kind === "human")
    return trigger.message.threadId ?? undefined;
  if (
    trigger.type === "subscription" &&
    !trigger.newRequest &&
    trigger.subscription.automaticSlot != null
  )
    return trigger.thread?.id;
}

function parentOf(trigger: AdmissionTrigger) {
  if (trigger.type === "record") return trigger.originTurnId;
  if (trigger.type === "request") return trigger.request.turnId;
  if (trigger.type === "subscription") return trigger.originTurnId;
  if (trigger.type === "host" && trigger.source === "recovery") return trigger.turn.id;
  if (trigger.type === "wake") return trigger.setInTurnId;
}

export const admitEffect = Effect.fn("admitEffect")(function* (
  db: DatabaseExecutor,
  triggers: AdmissionTrigger[],
  now = new Date(),
) {
  const suppressFollows = new Set<string>();
  const peerMentions = new Set<string>();
  let pendingAddress = false;
  const items: ItemRow[] = [];
  const locked = workspaceLocks(db, now);
  for (const trigger of triggers)
    for (const { agent, input } of yield* inputsFor(db, trigger)) {
      const decision = decideAdmission({
        ...input,
        locked: yield* locked(agent.organizationId),
      });
      if (decision.type === "check_thread_follow") {
        peerMentions.add(agent.agentActorEntityId);
        continue;
      }
      if (decision.type !== "admit") {
        if (decision.reason === "pending_address") pendingAddress = true;
        if (decision.reason === "pending_address" || decision.reason === "blocked_address")
          suppressFollows.add(agent.userAgentId);
        continue;
      }
      // A replay still owns its route even when the queue inserts nothing.
      if (trigger.type === "message") suppressFollows.add(agent.userAgentId);
      const session = yield* ensureSessionEffect(db, agent, decision.session, now);
      if (input.type === "message" && decision.source === "agent_message" && input.facts.delegation)
        yield* step(() => openCollaboration(db, input.facts.delegation!));
      if (input.type === "record" && input.facts.delegation)
        yield* step(() => openCollaboration(db, input.facts.delegation!));
      const item = yield* enqueueEffect(
        db,
        {
          session,
          parentTurnId:
            trigger.type === "message" && decision.source === "agent_message"
              ? (trigger.message.originTurnId ?? undefined)
              : parentOf(trigger),
          followThreadId: continuationThread(trigger),
          source: decision.source,
          sourceRef: decision.sourceRef,
          dedupeKey: decision.dedupeKey,
          body: decision.body,
          availableAt: decision.availableAt,
          batch: decision.batch,
        },
        now,
      );
      if (!item) continue;
      const channelMessage =
        trigger.type === "message" &&
        (trigger.conversationKind === "channel" || trigger.conversationKind === "group");
      if (
        channelMessage &&
        decision.sourceRef.source === "owner_message" &&
        decision.sourceRef.reason === "mention"
      )
        yield* ensureThreadFollowEffect(
          db,
          agent,
          trigger.message.conversationId,
          trigger.message.threadId ?? trigger.message.id,
          now,
        );
      yield* supersedeOlderTicks(db, item);
      items.push(item);
    }
  return {
    items,
    suppressFollows,
    peerMentions,
    pendingAddress,
    hints: items.map<RealtimeHint>((item) => ({
      audience: realtimeKeys.user(item.ownerUserId),
      domain: "agent-work",
      workOrganizationId: item.organizationId,
    })),
  };
});

export function admit(...args: Parameters<typeof admitEffect>) {
  return runWorkflow(admitEffect(...args));
}
