import {
  inboxItemMachine,
  liveTurnStatuses,
  triggerRegistry,
  turnMachine,
  type AgentSessionResetReason,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import {
  AccessDeniedError,
  ConflictError,
  ValidationError,
  violatedConstraint,
} from "../../../errors";
import { collaborationHeld } from "../admission/collaboration";
import { homeDeviceOf, oneTaskAtATime } from "../device/home";
import { backgroundSlot } from "../host/claims/claim";
import { availableAgentSlotsEffect } from "../host/claims/execution-slots";
import { liveStatuses, type TurnRow } from "../host/held-turn";
import { leaseUntil } from "../host/leases/lease-time";
import { settleUncertainTurnEffect } from "../host/lifecycle/uncertain";
import { inStates } from "../machine-sql";
import { hintPresence } from "../presence/presence";
import { hintQueuedSources } from "../presence/queued-presence";
import { claimableStatuses, setItemStatusEffect } from "../queue/items";
import { setSessionStatus } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { cancelWake } from "../queue/wakes";
import { agentWorkItems } from "../queue/work-items.schema";
import { visibleAmong } from "../status/status";
import { stopTurnsWorkflow } from "../turns/stop";
import { agentTurns } from "../turns/turns.schema";
import { failWork, runWorkflow, step, WorkFailure } from "../workflow";
import { heldReplies } from "./execution-limits";
import { ownedBy } from "./views";
import { and, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

const busy = "The agent is busy. Try again when it finishes.";

function changed(db: DatabaseExecutor, identity: SessionIdentity) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
}

const ownedTurn = Effect.fn("ownedTurn")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
) {
  const [turn] = yield* step(() =>
    db
      .select()
      .from(agentTurns)
      .where(and(eq(agentTurns.id, turnId), ownedBy(agentTurns, identity))),
  );
  if (!turn) return yield* failWork(new AccessDeniedError());
  return turn;
});

const attentionTurn = Effect.fn("attentionTurn")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
) {
  const turn = yield* ownedTurn(db, identity, turnId);
  if (turn.status !== "needs_attention")
    return yield* failWork(new ConflictError("This work does not need you."));
  return turn;
});

export function ownedItem(...args: Parameters<typeof ownedItemEffect>) {
  return runWorkflow(ownedItemEffect(...args));
}

const ownedItemEffect = Effect.fn("ownedItem")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
) {
  const [item] = yield* step(() =>
    db
      .select()
      .from(agentWorkItems)
      .where(and(eq(agentWorkItems.id, itemId), ownedBy(agentWorkItems, identity))),
  );
  if (!item) return yield* failWork(new AccessDeniedError());
  return item;
});

export function stopTurn(...args: Parameters<typeof stopTurnEffect>) {
  return runWorkflow(stopTurnEffect(...args));
}

const stopTurnEffect = Effect.fn("stopTurn")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
) {
  const turn = yield* ownedTurn(db, identity, turnId);
  if (!liveTurnStatuses.includes(turn.status))
    return yield* failWork(new ConflictError("This turn has ended."));
  yield* stopTurnsWorkflow(db, eq(agentTurns.id, turn.id), "stop");
  changed(db, identity);
});

export const rerun = Effect.fn("rerun")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  now: Date,
  options: { automatic?: boolean; resetGeneration?: number } = {},
) {
  if (turn.collaborationRootTurnId) {
    const [chain] = yield* step(() =>
      db
        .select({
          held: collaborationHeld(sql`${turn.collaborationRootTurnId}::uuid`),
        })
        .from(agentTurns)
        .where(eq(agentTurns.id, turn.collaborationRootTurnId!)),
    );
    if (!chain || chain.held)
      return yield* failWork(
        new ConflictError("Use the collaboration checkpoint to continue this work."),
      );
  }
  const [agent] = yield* step(() =>
    db
      .select({ enabled: userAgents.enabled, limit: userAgents.maxConcurrentTurns })
      .from(userAgents)
      .where(eq(userAgents.id, turn.userAgentId)),
  );
  if (!agent?.enabled) return yield* failWork(new ValidationError("Turn the agent on first."));
  const home = yield* step(() => homeDeviceOf(db, turn.userAgentId));
  if (!home)
    return yield* failWork(new ValidationError("Choose a desktop to run this agent first."));
  const [occupancy] = yield* step(() =>
    db
      .select({
        exclusiveDevice: oneTaskAtATime(home),
        sessionBusy: sql<boolean>`count(*) filter (where ${agentTurns.sessionId} = ${turn.sessionId}) > 0`,
        deviceBusy: sql<boolean>`count(*) filter (where ${agentTurns.leaseDeviceId} = ${home}) > 0`,
      })
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.ownerUserId, turn.ownerUserId),
          inArray(agentTurns.status, liveStatuses),
          ne(agentTurns.id, turn.id),
        ),
      ),
  );
  if (occupancy!.sessionBusy) return yield* failWork(new ConflictError(busy));
  if (occupancy!.exclusiveDevice && occupancy!.deviceBusy) {
    if (options.automatic) return false;
    return yield* failWork(
      new ConflictError(
        "This desktop runs one task at a time. Try again when the current task finishes.",
      ),
    );
  }
  const [executionSlot] = yield* availableAgentSlotsEffect(db, turn.userAgentId);
  if (
    options.automatic &&
    (executionSlot === undefined || !backgroundSlot(executionSlot, agent.limit))
  )
    return false;
  if (executionSlot === undefined) return yield* failWork(new ConflictError(busy));
  const values: Partial<typeof agentTurns.$inferInsert> = {
    status: turnMachine.events.retry.to,
    interruption: options.automatic ? "app" : null,
    executionSlot,
    exclusiveDevice: occupancy!.exclusiveDevice,
    attempt: turn.attempt + 1,
    startedAt: null,
    usage: null,
    generation: turn.generation + 1,
    attentionReason: null,
    error: null,
    quotaFailure: null,
    finishedAt: null,
    leaseDeviceId: home,
    leaseExpiresAt: leaseUntil(now),
  };
  if (options.resetGeneration !== undefined) values.resetGeneration = options.resetGeneration;
  const retried = yield* step(() =>
    db
      .update(agentTurns)
      .set(values)
      .where(
        and(
          eq(agentTurns.id, turn.id),
          eq(agentTurns.attempt, turn.attempt),
          inStates(agentTurns.status, turnMachine.from("retry")),
        ),
      )
      .returning({ id: agentTurns.id }),
  ).pipe(
    Effect.mapError((error) => {
      if (
        error.cause instanceof Error &&
        [
          "agent_turns_live_session_unique",
          "agent_turns_live_agent_slot_unique",
          "agent_turns_live_exclusive_device_unique",
        ].includes(violatedConstraint(error.cause) ?? "")
      )
        return new WorkFailure({ cause: new ConflictError(busy) });
      return error;
    }),
  );
  if (!retried.length) return yield* failWork(new ConflictError("This work does not need you."));
  yield* step(() => setSessionStatus(db, turn.sessionId, "work", now));
  return true;
});

/** Queues uncertain items to run again now, detached from their turn. */
function resendItems(db: DatabaseExecutor, target: SQL, now: Date) {
  return db
    .update(agentWorkItems)
    .set({
      status: inboxItemMachine.events.resend.to,
      steered: false,
      held: false,
      turnId: null,
      reason: null,
      availableAt: now,
      deadlineAt: now,
    })
    .where(and(target, inStates(agentWorkItems.status, inboxItemMachine.from("resend"))))
    .returning({ id: agentWorkItems.id });
}

export function retryTurn(...args: Parameters<typeof retryTurnEffect>) {
  return runWorkflow(retryTurnEffect(...args));
}

const retryTurnEffect = Effect.fn("retryTurn")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
  now = new Date(),
) {
  const turn = yield* attentionTurn(db, identity, turnId);
  const kept = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          eq(agentWorkItems.status, "submitted"),
          eq(agentWorkItems.steered, false),
        ),
      )
      .limit(1),
  );
  if (turn.attentionReason === "uncertain_input" && !kept.length) {
    yield* step(() => resendItems(db, eq(agentWorkItems.turnId, turn.id), now));
    yield* settleUncertainTurnEffect(db, turn.id, now);
  } else yield* rerun(db, turn, now);
  changed(db, identity);
});

export function dismissTurn(...args: Parameters<typeof dismissTurnEffect>) {
  return runWorkflow(dismissTurnEffect(...args));
}

const dismissTurnEffect = Effect.fn("dismissTurn")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
  now = new Date(),
) {
  const turn = yield* attentionTurn(db, identity, turnId);
  const dismissed = yield* step(() =>
    db
      .update(agentTurns)
      .set({ status: turnMachine.events.dismiss.to, finishedAt: now })
      .where(
        and(eq(agentTurns.id, turn.id), inStates(agentTurns.status, turnMachine.from("dismiss"))),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!dismissed.length) return yield* failWork(new ConflictError("This work does not need you."));
  const items = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          inArray(agentWorkItems.status, ["submitted", "uncertain"]),
        ),
      ),
  );
  yield* setItemStatusEffect(
    db,
    items.map((item) => item.id),
    "dismiss",
    { reason: "dismissed" },
  );
  changed(db, identity);
});

function resetSessions(
  db: DatabaseExecutor,
  ids: string[],
  reason: AgentSessionResetReason,
  now: Date,
) {
  return db
    .update(agentSessions)
    .set({
      resetGeneration: sql`${agentSessions.resetGeneration} + 1`,
      resetReason: reason,
      updatedAt: now,
    })
    .where(inArray(agentSessions.id, ids))
    .returning({ id: agentSessions.id, resetGeneration: agentSessions.resetGeneration });
}

export function startFresh(...args: Parameters<typeof startFreshEffect>) {
  return runWorkflow(startFreshEffect(...args));
}

const startFreshEffect = Effect.fn("startFresh")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turnId: string,
  now = new Date(),
) {
  const turn = yield* attentionTurn(db, identity, turnId);
  const [session] = yield* step(() => resetSessions(db, [turn.sessionId], "start_fresh", now));
  yield* rerun(db, turn, now, { resetGeneration: session!.resetGeneration });
  changed(db, identity);
});

export function sendNow(...args: Parameters<typeof sendNowEffect>) {
  return runWorkflow(sendNowEffect(...args));
}

const sendNowEffect = Effect.fn("sendNow")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
  now = new Date(),
) {
  const item = yield* ownedItemEffect(db, identity, itemId);
  if (!triggerRegistry[item.source].canStartTurn)
    return yield* failWork(new ValidationError("Context updates cannot interrupt work."));
  const deadlineAt = item.deadlineAt > now ? item.deadlineAt : now;
  const [moved] = yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ held: false, availableAt: now, deadlineAt })
      .where(and(eq(agentWorkItems.id, item.id), inArray(agentWorkItems.status, claimableStatuses)))
      .returning({ id: agentWorkItems.id }),
  );
  if (!moved) return yield* failWork(new ConflictError("This item no longer waits."));
  const [session] = yield* step(() =>
    db.select().from(agentSessions).where(eq(agentSessions.id, item.sessionId)),
  );
  const [stopped] = yield* stopTurnsWorkflow(
    db,
    and(eq(agentTurns.sessionId, session!.id), inArray(agentTurns.status, liveStatuses)),
    "owner",
  );
  changed(db, identity);
  return stopped?.id ?? null;
});

export async function continueItem(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
) {
  const item = await ownedItem(db, identity, itemId);
  const ref = item.sourceRef;
  if (ref.source !== "subscription_event" || !ref.thread || !item.goalTurnId)
    throw new ConflictError("This reply is no longer waiting for a new budget.");
  const [session] = await db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, item.sessionId));
  const conversationId = session?.destinationConversationId;
  if (!conversationId || !(await visibleAmong(db, identity, [conversationId])).size)
    throw new AccessDeniedError();
  const held = heldReplies(db, conversationId).as("held");
  // Seal this exact batch. Later observations must not borrow the owner's override.
  const [released] = await db
    .update(agentWorkItems)
    .set({ goalTurnId: null, sourceRef: { ...ref, thread: { ...ref.thread, sealed: true } } })
    .where(
      and(
        eq(agentWorkItems.id, item.id),
        eq(agentWorkItems.status, "pending"),
        eq(agentWorkItems.goalTurnId, item.goalTurnId),
        eq(agentWorkItems.sourceRef, ref),
        inArray(agentWorkItems.id, db.select({ id: held.itemId }).from(held)),
      ),
    )
    .returning({ id: agentWorkItems.id });
  if (!released) throw new ConflictError("This reply changed. Refresh and try again.");
  changed(db, identity);
  hintPresence(db, [session]);
}

export function resendItem(...args: Parameters<typeof resendItemEffect>) {
  return runWorkflow(resendItemEffect(...args));
}

const resendItemEffect = Effect.fn("resendItem")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
  now = new Date(),
) {
  const item = yield* ownedItemEffect(db, identity, itemId);
  const [resent] = yield* step(() => resendItems(db, eq(agentWorkItems.id, item.id), now));
  if (!resent) return yield* failWork(new ConflictError("This item is not uncertain."));
  if (item.turnId) yield* settleUncertainTurnEffect(db, item.turnId, now);
  changed(db, identity);
});

export function discardItem(...args: Parameters<typeof discardItemEffect>) {
  return runWorkflow(discardItemEffect(...args));
}

const discardItemEffect = Effect.fn("discardItem")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
  now = new Date(),
) {
  const item = yield* ownedItemEffect(db, identity, itemId);
  const discarded = yield* setItemStatusEffect(db, [item.id], "discard", {
    reason: "discarded",
    held: false,
  });
  if (!discarded.length)
    return yield* failWork(
      new ConflictError("This item no longer waits. Refresh to see its current work."),
    );
  yield* step(() => hintQueuedSources(db, [item.sourceRef]));
  if (item.turnId) yield* settleUncertainTurnEffect(db, item.turnId, now);
  if (item.goalTurnId && item.source === "subscription_event") {
    const [session] = yield* step(() =>
      db.select().from(agentSessions).where(eq(agentSessions.id, item.sessionId)),
    );
    if (session) hintPresence(db, [session]);
  }
  changed(db, identity);
});

/** The owner cancels a wake their agent set for itself, before it runs. */
export function cancelWakeItem(...args: Parameters<typeof cancelWakeItemEffect>) {
  return runWorkflow(cancelWakeItemEffect(...args));
}

const cancelWakeItemEffect = Effect.fn("cancelWakeItem")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  itemId: string,
) {
  const item = yield* ownedItemEffect(db, identity, itemId);
  const cancelled = yield* step(() => cancelWake(db, eq(agentWorkItems.id, item.id)));
  if (!cancelled) return yield* failWork(new ConflictError("This wake no longer waits."));
  changed(db, identity);
});

export function newTopic(...args: Parameters<typeof newTopicEffect>) {
  return runWorkflow(newTopicEffect(...args));
}

const newTopicEffect = Effect.fn("newTopic")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationId: string,
  now = new Date(),
) {
  const visible = yield* step(() => visibleAmong(db, identity, [conversationId]));
  if (!visible.size) return yield* failWork(new AccessDeniedError());
  const sessions = yield* step(() =>
    db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(
        and(
          ownedBy(agentSessions, identity),
          eq(agentSessions.kind, "dm"),
          eq(agentSessions.originConversationId, conversationId),
        ),
      ),
  );
  if (!sessions.length)
    return yield* failWork(new ValidationError("No agent works in this conversation."));
  const reset = yield* step(() =>
    resetSessions(
      db,
      sessions.map((session) => session.id),
      "new_topic",
      now,
    ),
  );
  changed(db, identity);
  return reset.map((session) => session.id);
});
