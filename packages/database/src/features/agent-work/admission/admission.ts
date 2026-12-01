import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  parseSessionKey,
  liveTurnStatuses,
  sessionKeys,
  subscriptionLimits,
  subscriptionTiming,
  wakeDedupeKeys,
  type InboxSource,
  type InboxSourceRef,
  type SubscriptionScope,
  type SubscriptionStatus,
  type TurnStatus,
} from "@substrate/contracts/agent-work";
import type { AgentTriggerKind } from "@substrate/contracts/agents";
import type { TurnKind } from "@substrate/contracts/harness-runtime";
import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";
import { recordTypes, type EntityType, type RecordType } from "@substrate/contracts/records";

import type { DatabaseExecutor } from "../../../core/executor";
import { messageReferences } from "../../../core/text/references";
import { homeDeviceOf } from "../home";
import {
  enqueue,
  openStatuses,
  setItemStatus,
  subscriptionEventIds,
  type ItemRow,
  type SubscriptionBatch,
} from "../items";
import { ensureSession, type AgentRef, type EnsureSessionInput } from "../sessions";
import { agentTurns } from "../turns.schema";
import { agentWorkItems } from "../work-items.schema";
import { messageInputs, recordInputs, requestPlace, subscriptionTurnsStarted } from "./facts";
import { wakeKind, wakeSessionKey } from "./wake-kind";
import { and, eq, ne } from "drizzle-orm";
import { createHash } from "node:crypto";

const passiveWindowMs = 10 * 60_000;
const passiveBatchBudget = 20;

export type MessageTrigger = {
  type: "message";
  organizationId: string;
  author: { kind: "human"; userId: string } | { kind: "agent"; actorEntityId: string };
  message: {
    id: string;
    conversationId: string;
    threadId: string | null;
    body: string;
    createdAt: Date;
  };
  conversationKind: ConversationKind;
};

export type RequestTrigger = {
  type: "request";
  source: "answer" | "approval_result";
  request: {
    id: string;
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

type ExistingSession = { id: string; key: string; parentSessionId?: string | null } & AgentRef;

type HelperTrigger = {
  type: "helper";
  source: "helper_task" | "helper_result";
  helperId: string;
  session: ExistingSession;
  body: string;
  dedupeKey: string;
};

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
  /** The agent the record now names as responsible. */
  responsible: AdmissionAgent;
};

/** Record events or discussion messages that matched one of the agent's subscriptions. */
export type SubscriptionTrigger = {
  type: "subscription";
  subscription: AgentRef & {
    id: string;
    scope: SubscriptionScope;
    status: SubscriptionStatus;
    destination: TurnPlace;
    lastFiredAt: Date | null;
  };
  activityIds: string[];
  messageIds: string[];
};

/** A setup or weekly review of the agent's subscriptions, in the owner's DM with the agent. */
export type ReviewTrigger = {
  type: "review";
  agent: AgentRef;
  reason: "setup" | "weekly";
  period: string;
  place: TurnPlace;
  body: string;
};

export type AdmissionTrigger =
  | ReflectTrigger
  | MessageTrigger
  | RequestTrigger
  | RoutineTrigger
  | HelperTrigger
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
  agent: AdmissionAgent;
  mentioned: boolean;
  participatedInThread: boolean;
  disabled: readonly AgentTriggerKind[];
  threadTurn: ThreadTurnFacts | null;
};

export type AdmissionInput =
  | {
      type: "reflect";
      trigger: ReflectTrigger;
      facts: { homeDeviceId: string | null; pending: boolean; covered: boolean; previous: number };
    }
  | { type: "message"; trigger: MessageTrigger; facts: MessageFacts }
  | { type: "request"; trigger: RequestTrigger; facts: { place: TurnPlace | null } }
  | { type: "routine"; trigger: RoutineTrigger }
  | { type: "helper"; trigger: HelperTrigger }
  | { type: "host"; trigger: HostTrigger; facts: { homeDeviceId: string | null } }
  | { type: "wake"; trigger: WakeTrigger }
  | { type: "review"; trigger: ReviewTrigger }
  | {
      type: "subscription";
      trigger: SubscriptionTrigger;
      /** Subscription turns the agent started in the current budget window. */
      facts: { turnsStarted: number };
    }
  | {
      type: "record";
      trigger: RecordTrigger;
      /** The agent now responsible for the record, and its DM with its owner. */
      facts: { agent: AdmissionAgent; place: TurnPlace | null };
    };

type AdmissionDenial =
  | "own_message"
  | "own_change"
  | "agent_author"
  | "not_owner"
  | "not_triggered"
  | "invalid_session"
  | "not_homed"
  | "not_active"
  | "budget";

export type AdmissionDecision =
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
  const addressed = messageReferences(trigger.message.body).some(
    (reference) => reference.kind === "agent",
  );
  return wakeKind({
    mentioned: facts.mentioned,
    directMessage: isDirectConversation(trigger.conversationKind),
    workedInThread: !!trigger.message.threadId && facts.participatedInThread && !addressed,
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
  const { author, message, conversationKind } = trigger;
  if (author.kind === "agent" && author.actorEntityId === facts.agent.actorId)
    return { type: "deny", reason: "own_message" };
  const kind =
    author.kind === "human" && author.userId === facts.agent.ownerUserId
      ? messageKind(trigger, facts)
      : undefined;
  if (kind) {
    const key = wakeSessionKey(conversationKind, message);
    return {
      type: "admit",
      source: "owner_message",
      sourceRef: {
        source: "owner_message",
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
      },
      session: {
        key,
        kind: isDirectConversation(conversationKind) ? "dm" : "thread",
        origin: {
          conversationId: message.conversationId,
          threadId: isDirectConversation(conversationKind)
            ? null
            : (message.threadId ?? message.id),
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
 * Only the owner wakes their agent: a person makes it responsible for a record, and that person
 * is its owner. The work runs in the owner's DM with the agent.
 */
function decideRecord(
  trigger: RecordTrigger,
  facts: Extract<AdmissionInput, { type: "record" }>["facts"],
): AdmissionDecision {
  const { changedBy, entity } = trigger;
  if (changedBy.kind === "agent")
    return {
      type: "deny",
      reason: changedBy.actorEntityId === facts.agent.actorId ? "own_change" : "agent_author",
    };
  if (changedBy.userId !== facts.agent.ownerUserId) return { type: "deny", reason: "not_owner" };
  if (!facts.place) return { type: "deny", reason: "invalid_session" };
  const record: RecordType = recordTypes[entity.type];
  const role = record.responsible?.label.toLowerCase() ?? "responsible actor";
  return {
    type: "admit",
    source: "record_event",
    sourceRef: { source: "record_event", entityId: entity.id, activityId: trigger.activityId },
    session: { key: sessionKeys.dm(facts.place.conversationId), kind: "dm", origin: facts.place },
    dedupeKey: wakeDedupeKeys.recordEvent(entity.id, trigger.activityId),
    body: `Your owner made you the ${role} of ${record.label.toLowerCase()} ${entity.id}.`,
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
function decideSubscription(
  trigger: SubscriptionTrigger,
  facts: Extract<AdmissionInput, { type: "subscription" }>["facts"],
): AdmissionDecision {
  const { subscription } = trigger;
  if (subscription.status !== "active") return { type: "deny", reason: "not_active" };
  if (facts.turnsStarted >= subscriptionLimits.dailyTurns)
    return { type: "deny", reason: "budget" };
  const first = trigger.activityIds[0] ?? trigger.messageIds[0];
  if (!first) return { type: "deny", reason: "not_triggered" };
  const listed = subscriptionEventIds(
    { activityIds: [], messageIds: [], more: 0 },
    { activityIds: trigger.activityIds, messageIds: trigger.messageIds },
  );
  const interval = subscriptionTiming.minIntervalMs[subscription.scope];
  return {
    type: "admit",
    source: "subscription_event",
    sourceRef: { source: "subscription_event", subscriptionId: subscription.id, ...listed },
    session: {
      key: sessionKeys.subscription(subscription.id),
      kind: "subscription",
      destination: subscription.destination,
    },
    dedupeKey: wakeDedupeKeys.subscriptionEvent(subscription.id, first),
    body: null,
    batch: {
      earliestStart: subscription.lastFiredAt
        ? new Date(subscription.lastFiredAt.getTime() + interval)
        : null,
    },
  };
}

/**
 * The input that finds an existing session. It repeats the helper parent: the insert that finds
 * the session checks its constraints before it sees the conflict.
 */
function existingSession(session: ExistingSession): EnsureSessionInput | null {
  const key = parseSessionKey(session.key);
  if (!key) return null;
  const { parentSessionId } = session;
  return parentSessionId
    ? { key: session.key, kind: key.kind, parentSessionId }
    : { key: session.key, kind: key.kind };
}

export function decideAdmission(input: AdmissionInput): AdmissionDecision {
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
      return decideSubscription(input.trigger, input.facts);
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
        dedupeKey: wakeDedupeKeys.subscriptionReview(trigger.agent.userAgentId, trigger.period),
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
    case "helper": {
      const { trigger } = input;
      const session = existingSession(trigger.session);
      if (!session) return { type: "deny", reason: "invalid_session" };
      return {
        type: "admit",
        source: trigger.source,
        sourceRef: { source: trigger.source, helperId: trigger.helperId },
        session,
        dedupeKey: trigger.dedupeKey,
        body: trigger.body,
      };
    }
    case "wake": {
      const { trigger } = input;
      const session = existingSession(trigger.session);
      if (!session || session.kind === "helper" || session.kind === "memory")
        return { type: "deny", reason: "invalid_session" };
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

async function inputsFor(
  db: DatabaseExecutor,
  trigger: AdmissionTrigger,
  now: Date,
): Promise<{ agent: AgentRef; input: AdmissionInput }[]> {
  switch (trigger.type) {
    case "reflect": {
      const homeDeviceId = await homeDeviceOf(db, trigger.agent.userAgentId);
      const previous = await db
        .select({ item: agentWorkItems, turnStatus: agentTurns.status })
        .from(agentWorkItems)
        .leftJoin(agentTurns, eq(agentTurns.id, agentWorkItems.turnId))
        .where(
          and(
            eq(agentWorkItems.organizationId, trigger.agent.organizationId),
            eq(agentWorkItems.userAgentId, trigger.agent.userAgentId),
            eq(agentWorkItems.source, "reflect"),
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
      return (await messageInputs(db, trigger)).map((input) => ({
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
    case "helper":
      return [{ agent: agentOf(trigger.session), input: { type: "helper", trigger } }];
    case "wake":
      return [{ agent: agentOf(trigger.session), input: { type: "wake", trigger } }];
    case "review":
      return [{ agent: trigger.agent, input: { type: "review", trigger } }];
    case "subscription": {
      const agent = agentOf(trigger.subscription);
      const turnsStarted = await subscriptionTurnsStarted(db, agent.userAgentId, now);
      return [{ agent, input: { type: "subscription", trigger, facts: { turnsStarted } } }];
    }
    case "record":
      return (await recordInputs(db, trigger)).map((input) => ({
        agent: agentOf(input.facts.agent),
        input,
      }));
    case "host": {
      const homeDeviceId = await homeDeviceOf(db, trigger.session.userAgentId);
      return [
        {
          agent: agentOf(trigger.session),
          input: { type: "host", trigger, facts: { homeDeviceId } },
        },
      ];
    }
  }
}

async function supersedeOlderTicks(db: DatabaseExecutor, item: ItemRow) {
  if (item.source !== "routine") return;
  const older = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.sessionId, item.sessionId),
        eq(agentWorkItems.source, "routine"),
        eq(agentWorkItems.status, "pending"),
        ne(agentWorkItems.id, item.id),
      ),
    );
  await setItemStatus(
    db,
    older.map((row) => row.id),
    "supersede",
  );
}

export async function admit(
  db: DatabaseExecutor,
  triggers: AdmissionTrigger[],
  now = new Date(),
): Promise<{ items: ItemRow[]; hints: RealtimeHint[] }> {
  const items: ItemRow[] = [];
  for (const trigger of triggers)
    for (const { agent, input } of await inputsFor(db, trigger, now)) {
      const decision = decideAdmission(input);
      if (decision.type !== "admit") continue;
      const session = await ensureSession(db, agent, decision.session, now);
      const item = await enqueue(
        db,
        {
          session,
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
      await supersedeOlderTicks(db, item);
      items.push(item);
    }
  const owners = new Set(items.map((item) => item.ownerUserId));
  return {
    items,
    hints: [...owners].map((userId) => ({
      audience: realtimeKeys.user(userId),
      domain: "agent-work",
    })),
  };
}
