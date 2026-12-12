import {
  inboxItemMachine,
  triggerRegistry,
  type InboxStatus,
} from "@substrate/contracts/agent-work";
import type { InputReceipt } from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { AccessDeniedError } from "../../../../errors";
import { deliverable } from "../../admission/activity";
import { goalLimits } from "../../admission/goal-budget";
import { inStates } from "../../machine-sql";
import {
  claimableStatuses,
  setItemStatusEffect,
  steerableSources,
  type ItemRow,
} from "../../queue/items";
import type { SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { stopTurnsWorkflow } from "../../turns/stop";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step, failWork } from "../../workflow";
import { deviceTurnCap, itemsWithSessions } from "../claims/claim";
import { availableAgentSlotsOfEffect, availableSlots } from "../claims/execution-slots";
import {
  heldTurnCondition,
  liveStatuses,
  requireDeviceTurn,
  requireHeldTurns,
  type TurnRow,
} from "../held-turn";
import { settleUncertainTurnEffect } from "../lifecycle/uncertain";
import { hostItems } from "../views";
import { and, eq, exists, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

/**
 * How long owner work waits behind an unattended turn before the server interrupts
 * that turn. The host tells the agent to wrap up as soon as the wait starts.
 */
export const ownerPreemptGraceMs = 60_000;

export interface SteerInput {
  attempt: number;
  harnessCanSteer: boolean;
  awaitingRequestIds: string[];
}

function joins(
  turn: TurnRow,
  item: ItemRow,
  session: SessionRow,
  input: SteerInput,
  rotating: boolean,
) {
  const ref = item.sourceRef;
  return (
    triggerRegistry[item.source].steerable &&
    (ref.source !== "thread_context" || ref.targetTurnId === turn.id) &&
    item.sessionId === turn.sessionId &&
    (item.goalTurnId === null || item.goalTurnId === (turn.goalTurnId ?? turn.id)) &&
    session.resetGeneration === turn.resetGeneration &&
    item.status === "pending" &&
    turn.kind === "interactive" &&
    input.harnessCanSteer &&
    !turn.handoff &&
    !rotating &&
    turn.status !== "stopping" &&
    !(ref.source === "approval_result" && input.awaitingRequestIds.includes(ref.requestId))
  );
}

const steerTurnEffect = Effect.fn("steerTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: SteerInput,
  now = new Date(),
) {
  const [result] = yield* steerTurnsWithChangesEffect(db, identity, [{ turnId, input }], now);
  const { items, waiting } = result!;
  return { items, waiting };
});

export function steerTurn(...args: Parameters<typeof steerTurnEffect>) {
  return runWorkflow(steerTurnEffect(...args));
}

function steeringDeviceTurns(db: DatabaseExecutor, deviceId: string) {
  return db
    .select({ sessionId: agentTurns.sessionId })
    .from(agentTurns)
    .where(and(eq(agentTurns.leaseDeviceId, deviceId), inArray(agentTurns.status, liveStatuses)));
}

/**
 * The free execution slots of each agent that has waiting items, from the limit read with those
 * items and the owner's live turns. An agent without waiting items has nothing to wait behind it.
 */
function knownAgentSlots(
  rows: { item: ItemRow; agentLimit: number }[],
  ownerTurns: { userAgentId: string; executionSlot: number }[],
) {
  const limits = new Map(rows.map(({ item, agentLimit }) => [item.userAgentId, agentLimit]));
  return new Map(
    [...limits].map(([userAgentId, limit]) => [
      userAgentId,
      availableSlots(
        ownerTurns.flatMap((turn) =>
          turn.userAgentId === userAgentId ? [{ slot: turn.executionSlot }] : [],
        ),
        limit,
      ),
    ]),
  );
}

/**
 * Steers several live turns of the device in one transaction. Their turns, the waiting items of
 * their agents, their agents' slots and their sessions' pending rotations are each read once.
 * Steering one turn only submits items of its own session, so another turn's reads stay valid;
 * every write is still guarded by the item's status.
 */
export const steerTurnsWithChangesEffect = Effect.fn("steerTurnsWithChanges")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  reported: { turnId: string; input: SteerInput }[],
  now = new Date(),
  /**
   * What the caller read in this transaction: the sessions of the device's live turns and the
   * execution slots of the owner's live turns.
   */
  known?: {
    deviceTurns: { sessionId: string }[];
    ownerTurns: { userAgentId: string; executionSlot: number }[];
  },
) {
  if (!reported.length) return [];
  const turns = yield* step(() =>
    requireHeldTurns(
      db,
      identity,
      reported.map(({ turnId, input }) => ({ turnId, attempt: input.attempt })),
      now,
    ),
  );
  const agentIds = [...new Set(turns.map((turn) => turn.userAgentId))];
  const agentRows = yield* step(() =>
    itemsWithSessions(db)
      .where(
        and(
          inArray(agentWorkItems.userAgentId, agentIds),
          eq(agentWorkItems.organizationId, identity.organizationId),
          inArray(agentWorkItems.source, steerableSources),
          deliverable(db, identity.deviceId, "start"),
          inArray(agentWorkItems.status, claimableStatuses),
          lte(agentWorkItems.availableAt, now),
        ),
      )
      .orderBy(agentWorkItems.availableAt, agentWorkItems.id),
  );
  const deviceTurns =
    known?.deviceTurns ?? (yield* step(() => steeringDeviceTurns(db, identity.deviceId)));
  const deviceFull = deviceTurns.length >= deviceTurnCap;
  let slots: Map<string, number[]> | undefined;
  if (deviceFull) slots = undefined;
  else if (known) slots = knownAgentSlots(agentRows, known.ownerTurns);
  else slots = yield* availableAgentSlotsOfEffect(db, agentIds);
  const rotating = new Set(
    (yield* step(() =>
      db
        .selectDistinct({ sessionId: agentWorkItems.sessionId })
        .from(agentWorkItems)
        .where(
          and(
            inArray(
              agentWorkItems.sessionId,
              turns.map((turn) => turn.sessionId),
            ),
            eq(agentWorkItems.source, "epoch"),
            deliverable(db, identity.deviceId),
            inArray(agentWorkItems.status, claimableStatuses),
          ),
        ),
    )).map((row) => row.sessionId),
  );
  const results = [];
  for (const [index, turn] of turns.entries()) {
    const { input } = reported[index]!;
    const rows = agentRows.filter(({ item }) => item.userAgentId === turn.userAgentId);
    const atCapacity = deviceFull || !slots?.get(turn.userAgentId)?.length;
    results.push(
      yield* steerHeldTurn(db, identity, turn, input, now, {
        rows,
        deviceTurns,
        atCapacity,
        rotation: rotating.has(turn.sessionId),
      }),
    );
  }
  return results;
});

const steerHeldTurn = Effect.fn("steerHeldTurn")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turn: TurnRow,
  input: SteerInput,
  now: Date,
  facts: {
    rows: { item: ItemRow; session: SessionRow }[];
    deviceTurns: { sessionId: string }[];
    atCapacity: boolean;
    rotation: boolean;
  },
) {
  const { rows, deviceTurns, atCapacity, rotation } = facts;
  const waiting = rows.filter(
    ({ item, session }) =>
      session.id === turn.sessionId ||
      (atCapacity &&
        item.lane === "owner" &&
        item.source !== "thread_context" &&
        !deviceTurns.some((live) => live.sessionId === session.id)),
  );
  const eligible: string[] = [];
  const hold: string[] = [];
  const passive: string[] = [];
  const ownerWaiting: ItemRow[] = [];
  for (const { item, session } of waiting) {
    if (joins(turn, item, session, input, rotation)) eligible.push(item.id);
    else if (item.source === "thread_context") passive.push(item.id);
    else if (item.lane === "owner") {
      ownerWaiting.push(item);
      if (!item.held) hold.push(item.id);
    }
  }
  const submitted = eligible.length
    ? yield* step(() =>
        db
          .update(agentWorkItems)
          .set({
            status: inboxItemMachine.events.submit.to,
            steered: true,
            held: false,
            turnId: turn.id,
          })
          .where(
            and(
              inArray(agentWorkItems.id, eligible),
              deliverable(db, identity.deviceId, "start"),
              exists(
                db
                  .select({ id: agentTurns.id })
                  .from(agentTurns)
                  .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
                  .where(
                    and(
                      heldTurnCondition(db, identity, turn.id, input.attempt, now),
                      ne(agentTurns.status, "stopping"),
                      eq(agentTurns.handoff, false),
                      eq(agentSessions.resetGeneration, agentTurns.resetGeneration),
                      eq(agentSessions.id, agentWorkItems.sessionId),
                    ),
                  ),
              ),
              eq(agentWorkItems.status, "pending"),
              inStates(agentWorkItems.status, inboxItemMachine.from("submit")),
            ),
          )
          .returning(),
      )
    : [];
  const steered = new Map(submitted.map((item) => [item.id, item]));
  const decisions = submitted.flatMap(({ id, sourceRef }) =>
    sourceRef.source === "owner_message" && sourceRef.overhead
      ? [{ id, ...sourceRef.overhead }]
      : [],
  );
  if (decisions.length) {
    const tokens = decisions.reduce((sum, item) => sum + item.tokens, 0);
    const elapsed = decisions.reduce((sum, item) => sum + item.elapsedMs, 0);
    const [charged] = yield* step(() =>
      db
        .update(agentTurns)
        .set({
          goalTokens: sql`${agentTurns.goalTokens}+${tokens}`,
          goalElapsedMs: sql`${agentTurns.goalElapsedMs}+${elapsed}`,
        })
        .where(
          and(
            eq(agentTurns.id, turn.goalTurnId ?? turn.id),
            lt(agentTurns.goalTokens, goalLimits.tokens - tokens),
            lt(agentTurns.goalElapsedMs, goalLimits.elapsedMs - elapsed),
          ),
        )
        .returning({ id: agentTurns.id }),
    );
    const ids = decisions.map(({ id }) => id);
    // Consume the charge with submission so an undelivered retry cannot pay twice.
    if (charged)
      yield* step(() =>
        db
          .update(agentWorkItems)
          .set({ sourceRef: sql`${agentWorkItems.sourceRef} - 'overhead'` })
          .where(inArray(agentWorkItems.id, ids)),
      );
    else {
      yield* step(() =>
        db
          .update(agentWorkItems)
          .set({
            status: inboxItemMachine.events.revertSteer.to,
            steered: false,
            turnId: null,
            held: true,
          })
          .where(
            and(
              inArray(agentWorkItems.id, ids),
              inStates(agentWorkItems.status, inboxItemMachine.from("revertSteer")),
            ),
          ),
      );
      for (const id of ids) {
        ownerWaiting.push(steered.get(id)!);
        steered.delete(id);
      }
    }
  }
  const preempts =
    turn.kind === "unattended" &&
    !turn.handoff &&
    ownerWaiting.some((item) => now.getTime() - item.availableAt.getTime() >= ownerPreemptGraceMs);
  const stopped = preempts ? yield* stopTurnsWorkflow(db, eq(agentTurns.id, turn.id), "owner") : [];
  yield* setItemStatusEffect(db, passive, "drop", { reason: "not_steerable" });
  if (hold.length)
    yield* step(() =>
      db
        .update(agentWorkItems)
        .set({ held: true })
        .where(
          and(inArray(agentWorkItems.id, hold), inArray(agentWorkItems.status, claimableStatuses)),
        ),
    );
  if (steered.size || hold.length)
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      scope: "host",
      workOrganizationId: turn.organizationId,
    });
  const items = eligible.flatMap((id) => {
    const item = steered.get(id);
    return item ? [item] : [];
  });
  return {
    items: yield* step(() => hostItems(db, items)),
    waiting: ownerWaiting.length > 0,
    changed: steered.size > 0 || stopped.length > 0,
  };
});

export type SteerResult = Extract<InputReceipt, { kind: "item" }>["result"];

export const reportSteerEffect = Effect.fn("reportSteer")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  itemId: string,
  input: { turnId: string; attempt: number; result: SteerResult },
  now = new Date(),
) {
  const turn = yield* step(() => requireDeviceTurn(db, identity, input.turnId));
  if (turn.attempt !== input.attempt) return { status: null };
  const mine = and(
    eq(agentWorkItems.id, itemId),
    eq(agentWorkItems.turnId, turn.id),
    eq(agentWorkItems.steered, true),
  );
  const [item] = yield* step(() => db.select().from(agentWorkItems).where(mine));
  if (!item) return yield* failWork(new AccessDeniedError());
  if (input.result === "undelivered") {
    yield* step(() =>
      db
        .update(agentWorkItems)
        .set({
          status: inboxItemMachine.events.revertSteer.to,
          steered: false,
          turnId: null,
          reason: null,
        })
        .where(and(mine, inStates(agentWorkItems.status, inboxItemMachine.from("revertSteer")))),
    );
    yield* settleUncertainTurnEffect(db, turn.id, now);
  } else if (input.result === "uncertain")
    yield* step(() =>
      db
        .update(agentWorkItems)
        .set({
          status: inboxItemMachine.events.unconfirm.to,
          held: false,
          reason: "steer_unconfirmed",
        })
        .where(and(mine, inStates(agentWorkItems.status, inboxItemMachine.from("unconfirm")))),
    );
  else if (input.result === "inaccessible") {
    yield* setItemStatusEffect(db, [item.id], "drop", { reason: "source_inaccessible" });
    yield* settleUncertainTurnEffect(db, turn.id, now);
  }
  if (input.result !== "delivered")
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      workOrganizationId: turn.organizationId,
    });
  const [current] = yield* step(() =>
    db
      .select({ status: agentWorkItems.status })
      .from(agentWorkItems)
      .where(eq(agentWorkItems.id, itemId)),
  );
  return { status: current?.status ?? null };
});

export function reportSteer(
  ...args: Parameters<typeof reportSteerEffect>
): Promise<{ status: InboxStatus | null }> {
  return runWorkflow(reportSteerEffect(...args));
}
