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
import { reserveAutomaticStart } from "../../admission/device-budget";
import { chargeStart, exhausted } from "../../admission/goal-budget";
import { currentTaskScope } from "../../admission/task-scope";
import { turnAnalytics } from "../../analytics";
import { inStates } from "../../machine-sql";
import { hintPresence, hintTurnPresence, isPresent } from "../../presence/presence";
import { setItemStatus } from "../../queue/items";
import { setSessionStatus, type AgentOwner } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { reserveRoutineRun } from "../../routines/limits";
import { currentWeeklyBody } from "../../subscriptions/review/review";
import { recordTurnSources } from "../../turns/turn-sources";
import { agentTurns } from "../../turns/turns.schema";
import { backgroundSlot, requestedInput } from "../claims/claim";
import {
  heldTurnCondition,
  holds,
  requireDeviceTurn,
  requireHeldTurn,
  requireHeldTurnWithSession,
  type TurnRow,
} from "../held-turn";
import { leaseUntil } from "../leases/lease-time";
import { finishTurn, noLease } from "./finish";
import { neverStarted, recoverTurn, requeueTurn } from "./recovery";
import { settleUncertainTurn } from "./uncertain";
import { and, eq, inArray, sql } from "drizzle-orm";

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

export async function startTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostStartInput>,
  now = new Date(),
) {
  const { turn, session } = await requireHeldTurnWithSession(
    db,
    identity,
    turnId,
    input.attempt,
    now,
  );
  if (input.droppedItemIds.length) {
    const owned = await db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(eq(agentWorkItems.turnId, turn.id), inArray(agentWorkItems.id, input.droppedItemIds)),
      );
    await setItemStatus(
      db,
      owned.map((item) => item.id),
      "drop",
      { reason: "source_inaccessible" },
    );
  }
  let status: TurnRow["status"] | null = turn.status;
  const inputs =
    turn.status === "assigned"
      ? await db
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
          .where(and(eq(agentWorkItems.turnId, turn.id), eq(agentWorkItems.status, "submitted")))
      : [];
  const requested = inputs.filter(requestedInput);
  const automatic = turn.attempt > 1 ? turn.interruption === "app" : !requested.length;
  let staleReview = false;
  for (const item of inputs) {
    const ref = item.sourceRef;
    if (item.held || ref.source !== "subscription_review" || ref.reason !== "weekly") continue;
    const body = await currentWeeklyBody(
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
  const defer = async () => {
    if (neverStarted(turn)) {
      await requeueTurn(db, turn, now, now);
      if (inputs.some((item) => item.held && item.source === "subscription_event"))
        await discardObservations(db, eq(agentWorkItems.sessionId, turn.sessionId));
    } else {
      await finishTurn(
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
    return { status: await statusOf(db, turn.id) };
  };
  if (turn.status === "assigned" && turn.attempt === 1) {
    if (staleReview || inputs.some((item) => item.held)) return defer();
    if (!inputs.length) {
      status = await fire(db, identity, turn, now, "cancel", { finishedAt: now, ...noLease });
      await setSessionStatus(db, turn.sessionId, "rest", now);
      changed(db, turn);
      return { status: status ?? (await statusOf(db, turn.id)) };
    }
  }
  let routineRun = false;
  if (turn.status === "assigned" && turn.attempt > 1) {
    // Owner retries clear interruption. Automatic retries are new model starts,
    // even when the interrupted turn originally contained a direct request.
    const [policy] = await db
      .select({
        enabled: userAgents.enabled,
        activity: userAgents.activity,
        paused: desktopDevices.backgroundPaused,
        scope: currentTaskScope(sql`${turn.sessionId}::uuid`),
        parent: liveParent(sql`${turn.sessionId}::uuid`),
        spent: exhausted(sql`${turn.sessionId}::uuid`),
      })
      .from(userAgents)
      .innerJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
      .where(and(eq(userAgents.id, turn.userAgentId), eq(desktopDevices.id, identity.deviceId)));
    const maintenance =
      inputs.length > 0 &&
      inputs.every(
        (item) =>
          (item.sourceRef.source === "subscription_review" && item.sourceRef.reason === "weekly") ||
          item.source === "reflect" ||
          (item.source === "recovery" && !item.held),
      );
    const held =
      automatic &&
      (policy?.paused ||
        (policy?.activity === "request" && !maintenance) ||
        inputs.some((item) => item.held));
    const allowed = policy?.enabled && policy.scope && policy.parent;
    if (!allowed || held || staleReview) return defer();
    // A requested turn can occupy the last slot. Its unattended retry must
    // release that slot and re-enter the queue for background capacity.
    if (automatic && (policy.spent || !backgroundSlot(turn.deviceSlot))) return defer();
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
    if (automatic) {
      // Keep the device → turn write order of pause and heartbeat. Roll the
      // reservation back to the savepoint if another caller started this attempt.
      const lost = new Error("Concurrent turn start");
      const stale = new Error("Routine occurrence expired");
      const tick = turn.startedAt ? undefined : inputs.find((item) => item.source === "routine");
      try {
        status = await db.transaction(async (tx) => {
          if (!(await reserveAutomaticStart(tx, identity.deviceId, now))) return null;
          const started = await run(tx);
          if (!started) throw lost;
          const ref = tick?.sourceRef;
          if (ref?.source === "routine") {
            const reserved = await reserveRoutineRun(
              tx,
              ref.routineId,
              turn.userAgentId,
              ref.revision,
              ref.scheduledAt,
              now,
            );
            if (!reserved) throw stale;
          }
          return started;
        });
        if (!status) return defer();
        routineRun = !!tick;
      } catch (error) {
        if (error === stale && tick) {
          status = await fire(db, identity, turn, now, "cancel", { finishedAt: now, ...noLease });
          if (status) {
            await setItemStatus(db, [tick.id], "drop", { reason: "routine_ended" });
            await setSessionStatus(db, turn.sessionId, "rest", now);
          }
        } else if (error === lost) status = null;
        else throw error;
      }
    } else status = await run(db);
    if (!status)
      return { status: (await requireHeldTurn(db, identity, turn.id, turn.attempt, now)).status };
  }
  if (input.sourceMessages?.length && (status === "running" || status === "waiting"))
    await recordTurnSources(db, turn, input.sourceMessages);
  if (turn.status === "assigned" && status === "running") {
    await chargeStart(db, turn.sessionId, turn.attempt, inputs, session, turn.id);
    const queued = requested.length ? requested : inputs;
    hintPresence(db, [session]);
    const common = await turnAnalytics(db, turn);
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
  changed(db, turn, routineRun ? "host-attention" : "host");
  return { status };
}

async function consumeEvidence(db: DatabaseExecutor, turn: TurnRow, ids: string[], now: Date) {
  if (!ids.length) return;
  await db
    .update(agentWorkItems)
    .set({ status: inboxItemMachine.events.consume.to, reason: null })
    .where(
      and(
        inArray(agentWorkItems.id, ids),
        eq(agentWorkItems.turnId, turn.id),
        inStates(agentWorkItems.status, inboxItemMachine.from("consume")),
      ),
    );
  await settleUncertainTurn(db, turn.id, now);
}

export async function receiveInline(
  db: DatabaseExecutor,
  turn: TurnRow,
  requestIds: string[] = [],
) {
  if (!requestIds.length) return;
  const waiting = await db
    .select({ id: agentWorkItems.id, sourceRef: agentWorkItems.sourceRef })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.sessionId, turn.sessionId),
        eq(agentWorkItems.source, "approval_result"),
        inStates(agentWorkItems.status, inboxItemMachine.from("receiveInline")),
      ),
    );
  const decided = new Set(requestIds);
  const ids = waiting.flatMap((item) =>
    item.sourceRef.source === "approval_result" && decided.has(item.sourceRef.requestId)
      ? [item.id]
      : [],
  );
  await setItemStatus(db, ids, "receiveInline", { turnId: turn.id, held: false, reason: null });
}

export async function progressTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostProgressInput>,
  now = new Date(),
) {
  const values: Partial<typeof agentTurns.$inferInsert> = { leaseExpiresAt: leaseUntil(now) };
  if (input.activity !== undefined) values.activity = input.activity;
  if (input.usage) values.usage = input.usage;
  if (input.wrappedUp) values.autoContinue = false;
  if (!input.state && !input.sourceMessages && !input.consumedItemIds.length) {
    const [updated] = await db
      .update(agentTurns)
      .set(values)
      .where(heldTurnCondition(db, identity, turnId, input.attempt, now))
      .returning({ status: agentTurns.status, replaced: sql<string | null>`old.activity` });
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
  const turn = await requireDeviceTurn(db, identity, turnId);
  if (!holds(turn, identity.deviceId, input.attempt, now)) {
    if (turn.attempt === input.attempt) await consumeEvidence(db, turn, input.consumedItemIds, now);
    return { status: turn.status };
  }
  let flipped = false;
  if (input.state === "waiting") flipped = (await fire(db, identity, turn, now, "wait")) !== null;
  if (input.state === "running" && turn.status === "waiting")
    flipped = (await fire(db, identity, turn, now, "run")) !== null;
  const [updated] = await db
    .update(agentTurns)
    .set(values)
    .where(heldTurnCondition(db, identity, turn.id, turn.attempt, now))
    .returning({ status: agentTurns.status });
  if (!updated) return { status: await statusOf(db, turn.id) };
  const sourced =
    !!input.sourceMessages && (await recordTurnSources(db, turn, input.sourceMessages));
  await consumeEvidence(db, turn, input.consumedItemIds, now);
  if (flipped) await hintTurnPresence(db, [turn]);
  if (input.state) changed(db, turn);
  else if (sourced || (input.activity !== undefined && input.activity !== turn.activity))
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      scope: "activity",
      workOrganizationId: turn.organizationId,
    });
  return { status: updated.status };
}

export async function finishHeldTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: HostCommandBody<HostFinishInput>,
  now = new Date(),
) {
  const { turn, session } = await requireHeldTurnWithSession(
    db,
    identity,
    turnId,
    input.attempt,
    now,
  );
  await receiveInline(db, turn, input.decidedRequestIds);
  const result = await finishTurn(db, turn, input, identity.deviceId, now, { session });
  if (result && isPresent(turn.status)) hintPresence(db, [session]);
  changed(db, turn, "host-attention");
  if (!result)
    return { status: await statusOf(db, turn.id), consumed: [], requeued: [], uncertain: [] };
  return result;
}

export async function retryTurnLater(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: { attempt: number; delayMs: number },
  now = new Date(),
) {
  const turn = await requireHeldTurn(db, identity, turnId, input.attempt, now);
  if (neverStarted(turn)) {
    await requeueTurn(db, turn, new Date(now.getTime() + input.delayMs), now);
    changed(db, turn);
    return { result: "requeued" as const };
  }
  return { result: "kept" as const };
}

export async function recoverHeldTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: { attempt: number; unfinishedTool: boolean; unfinishedToolReplayable?: boolean },
  now = new Date(),
) {
  const { turn, session } = await requireHeldTurnWithSession(
    db,
    identity,
    turnId,
    input.attempt,
    now,
  );
  const decision = await recoverTurn(db, turn, input, identity.deviceId, now);
  if (isPresent(turn.status)) hintPresence(db, [session]);
  changed(db, turn, "host-attention");
  return decision;
}
