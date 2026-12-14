import { inboxItemMachine, turnMachine } from "@substrate/contracts/agent-work";
import { interruptionNote } from "@substrate/contracts/agent-work/control";
import type {
  HostCommandBody,
  HostFinishInput,
  HostProgressInput,
  HostStartInput,
} from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../../core/devices/schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { deliverable, discardObservations, liveParent } from "../../admission/activity";
import { chargeCollaborationStart } from "../../admission/collaboration-budget";
import { reserveAutomaticStart } from "../../admission/device-budget";
import { chargeStartEffect, exhausted } from "../../admission/goal-budget";
import { currentTaskScope } from "../../admission/task-scope";
import { turnAnalytics } from "../../analytics";
import { inStates } from "../../machine-sql";
import { hintPresence, hintTurnPresence, isPresent } from "../../presence/presence";
import { hintQueuedSources } from "../../presence/queued-presence";
import { setItemStatusEffect } from "../../queue/items";
import { setSessionStatus, type AgentOwner } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { reserveRoutineRun } from "../../routines/limits";
import { currentWeeklyBodyEffect } from "../../subscriptions/review/review";
import { recordTurnSources } from "../../turns/turn-sources";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow, WorkFailure } from "../../workflow";
import { backgroundSlot, chargeSubscriptionStart, requestedInput } from "../claims/claim";
import {
  heldTurnCondition,
  holds,
  requireDeviceTurn,
  requireHeldTurn,
  requireHeldTurnWithSession,
  type TurnRow,
} from "../held-turn";
import { leaseUntil } from "../leases/lease-time";
import { finishTurnEffect, noLease } from "./finish";
import { neverStarted, recoverTurnEffect, requeueTurnEffect } from "./recovery";
import { settleUncertainTurnEffect } from "./uncertain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect, DateTime, Schema } from "effect";

class ConcurrentStart extends Schema.TaggedError<
  ConcurrentStart,
  { readonly brand: unique symbol }
>()("ConcurrentStart", {}) {}
class UnreservedCollaboration extends Schema.TaggedError<
  UnreservedCollaboration,
  { readonly brand: unique symbol }
>()("UnreservedCollaboration", {}) {}
class UnreservedTick extends Schema.TaggedError<
  UnreservedTick,
  { readonly brand: unique symbol }
>()("UnreservedTick", {
  itemId: Schema.String,
  reason: Schema.Literals(["defer", "expired"]),
}) {}

// Roll back the device reservation and turn transition together on either conflict.
// Handle only these two outcomes; a database failure must abort the outer transaction.
function reserveStart(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turn: TurnRow,
  now: Date,
  run: (tx: DatabaseExecutor) => Promise<TurnRow["status"] | null>,
  tick?: Pick<typeof agentWorkItems.$inferSelect, "id" | "sourceRef">,
  automatic = true,
) {
  return Effect.tryPromise({
    try: () =>
      db.transaction(async (tx) => {
        if (automatic && !(await reserveAutomaticStart(tx, identity.deviceId, now)))
          return { kind: "defer" } as const;
        const status = await run(tx);
        if (!status) throw new ConcurrentStart();
        if (!(await chargeCollaborationStart(tx, turn))) throw new UnreservedCollaboration();
        const ref = tick?.sourceRef;
        if (tick && ref?.source === "routine") {
          const reserved = await reserveRoutineRun(
            tx,
            ref.routineId,
            turn.userAgentId,
            ref.revision,
            ref.scheduledAt,
            now,
          );
          if (reserved !== "reserved")
            throw new UnreservedTick({ itemId: tick.id, reason: reserved });
        }
        return { kind: "started", status } as const;
      }),
    catch: (cause) =>
      cause instanceof ConcurrentStart ||
      cause instanceof UnreservedTick ||
      cause instanceof UnreservedCollaboration
        ? cause
        : new WorkFailure({ cause }),
  }).pipe(
    Effect.uninterruptible,
    Effect.catchTags({
      ConcurrentStart: () => Effect.succeed({ kind: "lost" } as const),
      UnreservedCollaboration: () => Effect.succeed({ kind: "defer" } as const),
      UnreservedTick: ({ itemId, reason }) => Effect.succeed({ kind: reason, itemId } as const),
    }),
  );
}

/**
 * Hints a change the home host made on its own turn. `host-attention` when it can change what
 * needs the owner or a routine (a turn's end or recovery, a routine run's start).
 */
function changed(
  db: DatabaseExecutor,
  turn: AgentOwner,
  scope: "host" | "host-attention" = "host",
) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(turn.ownerUserId),
    domain: "agent-work",
    scope,
    workOrganizationId: turn.organizationId,
  });
}

async function statusOf(db: DatabaseExecutor, turnId: string) {
  const [row] = await db
    .select({ status: agentTurns.status })
    .from(agentTurns)
    .where(eq(agentTurns.id, turnId));
  return row!.status;
}

/** The turn's new status, or null when the turn was no longer in a state the event leaves. */
async function fire(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turn: TurnRow,
  now: Date,
  event: keyof typeof turnMachine.events,
  values: Partial<typeof agentTurns.$inferInsert> = {},
) {
  const [updated] = await db
    .update(agentTurns)
    .set({ status: turnMachine.events[event].to, ...values })
    .where(
      and(
        heldTurnCondition(db, identity, turn.id, turn.attempt, now),
        event === "run" || event === "cancel" ? eq(agentTurns.status, turn.status) : undefined,
        inStates(agentTurns.status, turnMachine.from(event)),
      ),
    )
    .returning({ status: agentTurns.status });
  return updated?.status ?? null;
}

const startTurnEffect = Effect.fn("AgentWork.startTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostStartInput>,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const { turn, session } = yield* step(() =>
    requireHeldTurnWithSession(db, identity, turnId, input.attempt, now),
  );
  if (input.droppedItemIds.length) {
    const owned = yield* step(() =>
      db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(eq(agentWorkItems.turnId, turn.id), inArray(agentWorkItems.id, input.droppedItemIds)),
        ),
    );
    yield* setItemStatusEffect(
      db,
      owned.map((item) => item.id),
      "drop",
      { reason: "source_inaccessible" },
    );
  }
  let status: TurnRow["status"] | null = turn.status;
  const inputs =
    turn.status === "assigned"
      ? yield* step(() =>
          db
            .select({
              id: agentWorkItems.id,
              source: agentWorkItems.source,
              sourceRef: agentWorkItems.sourceRef,
              body: agentWorkItems.body,
              createdAt: agentWorkItems.createdAt,
              availableAt: agentWorkItems.availableAt,
              held: sql<boolean>`not ${deliverable(db, identity.deviceId, "start")}`,
            })
            .from(agentWorkItems)
            .where(and(eq(agentWorkItems.turnId, turn.id), eq(agentWorkItems.status, "submitted"))),
        )
      : [];
  const requested = inputs.filter(requestedInput);
  const automatic = turn.attempt > 1 ? turn.interruption === "app" : !requested.length;
  let staleReview = false;
  for (const item of inputs) {
    const ref = item.sourceRef;
    if (item.held || ref.source !== "subscription_review" || ref.reason !== "weekly") continue;
    const body = yield* currentWeeklyBodyEffect(
      db,
      turn,
      session?.originConversationId ?? null,
      ref.period,
      item.createdAt,
      now,
    );
    // The host already has the claimed text. Make it claim fresh evidence before starting.
    if (body === null || body !== item.body) staleReview = true;
  }
  const defer = Effect.gen(function* () {
    if (neverStarted(turn)) {
      yield* requeueTurnEffect(db, turn, now, now, "start_policy");
      if (inputs.some((item) => item.held && item.source === "subscription_event"))
        yield* step(() => discardObservations(db, eq(agentWorkItems.sessionId, turn.sessionId)));
    } else {
      yield* finishTurnEffect(
        db,
        turn,
        {
          status: "interrupted",
          interruption: "app",
          resume: staleReview ? undefined : (interruptionNote("app") ?? undefined),
        },
        identity.deviceId,
        now,
        { session },
      );
    }
    changed(db, turn);
    return { status: yield* step(() => statusOf(db, turn.id)) };
  });
  if (turn.status === "assigned" && turn.attempt === 1) {
    if (staleReview || inputs.some((item) => item.held)) return yield* defer;
    if (!inputs.length) {
      status = yield* step(() =>
        fire(db, identity, turn, now, "cancel", { finishedAt: now, ...noLease }),
      );
      yield* step(() => setSessionStatus(db, turn.sessionId, "rest", now));
      changed(db, turn);
      return { status: status ?? (yield* step(() => statusOf(db, turn.id))) };
    }
  }
  let scheduledRun = false;
  if (turn.status === "assigned" && turn.attempt > 1) {
    // Owner retries clear interruption. Automatic retries are new model starts,
    // even when the interrupted turn originally contained a direct request.
    const [policy] = yield* step(() =>
      db
        .select({
          enabled: userAgents.enabled,
          limit: userAgents.maxConcurrentTurns,
          paused: desktopDevices.backgroundPaused,
          scope: currentTaskScope(sql`${turn.sessionId}::uuid`),
          parent: liveParent(sql`${turn.sessionId}::uuid`),
          spent: exhausted(sql`${turn.sessionId}::uuid`),
        })
        .from(userAgents)
        .innerJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
        .where(and(eq(userAgents.id, turn.userAgentId), eq(desktopDevices.id, identity.deviceId))),
    );
    const held = automatic && (policy?.paused || inputs.some((item) => item.held));
    const allowed = policy?.enabled && policy.scope && policy.parent;
    if (!allowed || held || staleReview) return yield* defer;
    // A requested turn can occupy the last slot. Its unattended retry must
    // release that slot and re-enter the queue for background capacity.
    if (automatic && (policy.spent || !backgroundSlot(turn.executionSlot, policy.limit)))
      return yield* defer;
  }
  if (turn.status === "assigned") {
    const run = (tx: DatabaseExecutor) =>
      fire(tx, identity, turn, now, "run", {
        startedAt: now,
        usage: null,
        reportSent:
          turn.attempt === 1 &&
          inputs.some(({ source }) => source === "routine" || source === "subscription_event")
            ? false
            : undefined,
        leaseExpiresAt: leaseUntil(now),
      });
    const collaborationCharge =
      turn.collaborationRootTurnId &&
      !(
        turn.collaborationRootTurnId === turn.id &&
        turn.attempt === 1 &&
        turn.kind === "interactive"
      );
    if (automatic || collaborationCharge) {
      const tick =
        automatic && turn.attempt === 1
          ? inputs.find((item) => item.source === "routine")
          : undefined;
      const reservation = yield* reserveStart(db, identity, turn, now, run, tick, automatic);
      switch (reservation.kind) {
        case "defer":
          return yield* defer;
        case "lost":
          status = null;
          break;
        case "started":
          status = reservation.status;
          scheduledRun = !!tick;
          break;
        case "expired":
          status = yield* step(() =>
            fire(db, identity, turn, now, "cancel", { finishedAt: now, ...noLease }),
          );
          if (status) {
            yield* setItemStatusEffect(db, [reservation.itemId], "drop", {
              reason: "routine_ended",
            });
            yield* step(() => setSessionStatus(db, turn.sessionId, "rest", now));
          }
          break;
      }
    } else status = yield* step(() => run(db));
    if (!status)
      return {
        status: (yield* step(() => requireHeldTurn(db, identity, turn.id, turn.attempt, now)))
          .status,
      };
  }
  const { sourceMessages } = input;
  if (sourceMessages?.length && (status === "running" || status === "waiting"))
    yield* step(() => recordTurnSources(db, turn, sourceMessages));
  if (turn.status === "assigned" && status === "running") {
    const fired = inputs.find((item) => item.source === "subscription_event")?.sourceRef;
    if (turn.attempt === 1 && fired?.source === "subscription_event") {
      yield* chargeSubscriptionStart(db, turn, fired.subscriptionId, now);
      scheduledRun = true;
    }
    yield* chargeStartEffect(db, turn.sessionId, turn.attempt, inputs, session, turn.id);
    const queued = requested.length ? requested : inputs;
    hintPresence(db, [session]);
    yield* step(() =>
      hintQueuedSources(
        db,
        inputs.map((item) => item.sourceRef),
      ),
    );
    const common = yield* step(() => turnAnalytics(db, turn));
    effectsFor(db).track({
      ...common,
      event: "agent_turn_started",
      timestamp: now,
      properties: {
        ...common.properties,
        trigger_types: [...new Set(inputs.map((item) => item.source))],
        device_id: identity.deviceId,
        automatic,
        queue_wait_ms:
          turn.attempt === 1 && queued.length
            ? Math.max(
                0,
                now.getTime() -
                  Math.min(
                    ...queued.map((item) =>
                      (automatic ? item.availableAt : item.createdAt).getTime(),
                    ),
                  ),
              )
            : null,
      },
    });
  }
  changed(db, turn, scheduledRun ? "host-attention" : "host");
  return { status };
});

export function startTurn(...args: Parameters<typeof startTurnEffect>) {
  return runWorkflow(startTurnEffect(...args));
}

const consumeEvidence = Effect.fnUntraced(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  ids: string[],
  now: Date,
) {
  if (!ids.length) return;
  yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events.consume.to, reason: null })
      .where(
        and(
          inArray(agentWorkItems.id, ids),
          eq(agentWorkItems.turnId, turn.id),
          inStates(agentWorkItems.status, inboxItemMachine.from("consume")),
        ),
      ),
  );
  yield* settleUncertainTurnEffect(db, turn.id, now);
});

export const receiveInlineEffect = Effect.fn("AgentWork.receiveInline")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  requestIds: string[] = [],
) {
  if (!requestIds.length) return;
  const waiting = yield* step(() =>
    db
      .select({ id: agentWorkItems.id, sourceRef: agentWorkItems.sourceRef })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sessionId, turn.sessionId),
          eq(agentWorkItems.source, "approval_result"),
          inStates(agentWorkItems.status, inboxItemMachine.from("receiveInline")),
        ),
      ),
  );
  const decided = new Set(requestIds);
  const ids = waiting.flatMap((item) =>
    item.sourceRef.source === "approval_result" && decided.has(item.sourceRef.requestId)
      ? [item.id]
      : [],
  );
  yield* setItemStatusEffect(db, ids, "receiveInline", {
    turnId: turn.id,
    held: false,
    reason: null,
  });
});

const progressTurnEffect = Effect.fn("AgentWork.progressTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostProgressInput>,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const values: Partial<typeof agentTurns.$inferInsert> = { leaseExpiresAt: leaseUntil(now) };
  if (input.activity !== undefined) values.activity = input.activity;
  if (input.usage) values.usage = input.usage;
  if (input.wrappedUp) values.autoContinue = false;
  if (!input.state && !input.sourceMessages && !input.consumedItemIds.length) {
    const [updated] = yield* step(() =>
      db
        .update(agentTurns)
        .set(values)
        .where(heldTurnCondition(db, identity, turnId, input.attempt, now))
        .returning({ status: agentTurns.status, replaced: sql<string | null>`old.activity` }),
    );
    if (updated) {
      if (input.activity !== undefined && input.activity !== updated.replaced)
        effectsFor(db).hint({
          audience: realtimeKeys.user(identity.userId),
          domain: "agent-work",
          scope: "activity",
          workOrganizationId: identity.organizationId,
        });
      return { status: updated.status };
    }
  }
  const turn = yield* step(() => requireDeviceTurn(db, identity, turnId));
  if (!holds(turn, identity.deviceId, input.attempt, now)) {
    if (turn.attempt === input.attempt)
      yield* consumeEvidence(db, turn, input.consumedItemIds, now);
    return { status: turn.status };
  }
  let flipped = false;
  if (input.state === "waiting")
    flipped = (yield* step(() => fire(db, identity, turn, now, "wait"))) !== null;
  if (input.state === "running" && turn.status === "waiting")
    flipped = (yield* step(() => fire(db, identity, turn, now, "run"))) !== null;
  const [updated] = yield* step(() =>
    db
      .update(agentTurns)
      .set(values)
      .where(heldTurnCondition(db, identity, turn.id, turn.attempt, now))
      .returning({ status: agentTurns.status }),
  );
  if (!updated) return { status: yield* step(() => statusOf(db, turn.id)) };
  const { sourceMessages } = input;
  const sourced =
    !!sourceMessages && (yield* step(() => recordTurnSources(db, turn, sourceMessages)));
  yield* consumeEvidence(db, turn, input.consumedItemIds, now);
  if (flipped) yield* step(() => hintTurnPresence(db, [turn]));
  if (input.state) changed(db, turn);
  else if (sourced || (input.activity !== undefined && input.activity !== turn.activity))
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      scope: "activity",
      workOrganizationId: turn.organizationId,
    });
  return { status: updated.status };
});

export function progressTurn(...args: Parameters<typeof progressTurnEffect>) {
  return runWorkflow(progressTurnEffect(...args));
}

const finishHeldTurnEffect = Effect.fn("AgentWork.finishHeldTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostFinishInput>,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const { turn, session } = yield* step(() =>
    requireHeldTurnWithSession(db, identity, turnId, input.attempt, now),
  );
  yield* receiveInlineEffect(db, turn, input.decidedRequestIds);
  const result = yield* finishTurnEffect(db, turn, input, identity.deviceId, now, { session });
  if (result && isPresent(turn.status)) {
    if (session?.kind === "subscription") yield* step(() => hintTurnPresence(db, [turn]));
    else hintPresence(db, [session]);
  }
  changed(db, turn, "host-attention");
  if (!result)
    return {
      status: yield* step(() => statusOf(db, turn.id)),
      consumed: [],
      requeued: [],
      uncertain: [],
    };
  return result;
});

export function finishHeldTurn(...args: Parameters<typeof finishHeldTurnEffect>) {
  return runWorkflow(finishHeldTurnEffect(...args));
}

const retryTurnLaterEffect = Effect.fn("AgentWork.retryTurnLater")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: { attempt: number; delayMs: number },
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const turn = yield* step(() => requireHeldTurn(db, identity, turnId, input.attempt, now));
  if (neverStarted(turn)) {
    yield* requeueTurnEffect(db, turn, new Date(now.getTime() + input.delayMs), now, "host_retry");
    changed(db, turn);
    return { result: "requeued" as const };
  }
  return { result: "kept" as const };
});

export function retryTurnLater(...args: Parameters<typeof retryTurnLaterEffect>) {
  return runWorkflow(retryTurnLaterEffect(...args));
}

const recoverHeldTurnEffect = Effect.fn("AgentWork.recoverHeldTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: { attempt: number; unfinishedTool: boolean; unfinishedToolReplayable?: boolean },
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const { turn, session } = yield* step(() =>
    requireHeldTurnWithSession(db, identity, turnId, input.attempt, now),
  );
  const decision = yield* recoverTurnEffect(db, turn, input, identity.deviceId, now);
  if (isPresent(turn.status)) {
    if (session?.kind === "subscription") yield* step(() => hintTurnPresence(db, [turn]));
    else hintPresence(db, [session]);
  }
  changed(db, turn, "host-attention");
  return decision;
});

export function recoverHeldTurn(...args: Parameters<typeof recoverHeldTurnEffect>) {
  return runWorkflow(recoverHeldTurnEffect(...args));
}
