import {
  inboxItemMachine,
  turnMachine,
  type TurnAttentionReason,
  type TurnInterruption,
} from "@substrate/contracts/agent-work";
import { interruptionNote, type RecoveryDecision } from "@substrate/contracts/agent-work/control";

import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { ConflictError } from "../../../../errors";
import { chargeUsageEffect } from "../../admission/goal-budget";
import { trackTurnFinished } from "../../analytics";
import { inStates } from "../../machine-sql";
import { setItemStatusEffect } from "../../queue/items";
import { setSessionStatus } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow, failWork, type WorkFailure } from "../../workflow";
import type { TurnRow } from "../held-turn";
import { leaseUntil } from "../leases/lease-time";
import { finishTurnEffect, noLease, type FinishTurnInput } from "./finish";
import { and, eq, isNull, or } from "drizzle-orm";
import { Effect } from "effect";

/** How often a turn whose host died continues by itself before it needs the owner. */
export const maxAutoRecoveries = 3;

export const neverStarted = (turn: TurnRow) =>
  turn.status === "assigned" && turn.startedAt === null && turn.attempt === 1;

export const requeueTurnEffect = Effect.fn("AgentWork.requeueTurn")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  availableAt: Date,
  now: Date,
  reason: "host_retry" | "start_policy" | "lease_lost" | "invalidated" = "invalidated",
) {
  const cancelled = yield* step(() =>
    db
      .update(agentTurns)
      .set({ status: turnMachine.events.cancel.to, finishedAt: now, ...noLease })
      .where(
        and(
          eq(agentTurns.id, turn.id),
          eq(agentTurns.attempt, turn.attempt),
          turn.leaseDeviceId === null
            ? isNull(agentTurns.leaseDeviceId)
            : eq(agentTurns.leaseDeviceId, turn.leaseDeviceId),
          eq(agentTurns.status, "assigned"),
          inStates(agentTurns.status, turnMachine.from("cancel")),
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!cancelled.length) {
    if (reason === "invalidated") return false;
    return yield* failWork(new ConflictError("This device no longer runs this turn."));
  }
  yield* step(() =>
    db
      .update(agentWorkItems)
      .set({
        status: inboxItemMachine.events.unclaim.to,
        turnId: null,
        availableAt,
        deadlineAt: availableAt,
      })
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          inStates(agentWorkItems.status, inboxItemMachine.from("unclaim")),
          eq(agentWorkItems.steered, false),
        ),
      ),
  );
  yield* step(() => setSessionStatus(db, turn.sessionId, "rest", now));
  effectsFor(db).track({
    event: "agent_start_deferred",
    id: turn.id,
    userId: turn.ownerUserId,
    organizationId: turn.organizationId,
    timestamp: now,
    properties: {
      agent_id: turn.userAgentId,
      session_id: turn.sessionId,
      turn_id: turn.id,
      delay_ms: Math.max(0, availableAt.getTime() - now.getTime()),
      reason,
    },
  });
  return true;
});

export function requeueTurn(...args: Parameters<typeof requeueTurnEffect>) {
  return runWorkflow(requeueTurnEffect(...args));
}

async function isMemoryReview(db: DatabaseExecutor, turn: TurnRow) {
  const [session] = await db
    .select({ kind: agentSessions.kind })
    .from(agentSessions)
    .where(eq(agentSessions.id, turn.sessionId));
  return session?.kind === "memory";
}

export const endLostTurnEffect = Effect.fn("AgentWork.endLostTurn")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  interruption: TurnInterruption,
  now: Date,
): Effect.fn.Return<RecoveryDecision, WorkFailure> {
  if (yield* step(() => isMemoryReview(db, turn))) {
    yield* finishTurnEffect(
      db,
      turn,
      { status: "failed", error: "Memory review host stopped.", interruption },
      null,
      now,
    );
    return { action: "interrupted" };
  }
  if (neverStarted(turn)) {
    yield* requeueTurnEffect(db, turn, now, now, "lease_lost");
    return { action: "requeued" };
  }
  const stopped = turn.status === "stopping" && turn.interruption === "stop";
  const action = stopped ? "cancelled" : "interrupted";
  const input: FinishTurnInput = {
    status: action,
    interruption: turn.status === "stopping" ? turn.interruption : interruption,
  };
  const note = interruptionNote(input.interruption ?? null);
  if (action === "interrupted" && note && !turn.handoff) input.resume = note;
  const result = yield* finishTurnEffect(db, turn, input, null, now);
  if (result?.status === "needs_attention")
    return { action: "needs_attention", reason: "uncertain_input" };
  return { action };
});

export const recoverTurnEffect = Effect.fn("AgentWork.recoverTurn")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  evidence: { unfinishedTool: boolean; unfinishedToolReplayable?: boolean },
  deviceId: string,
  now: Date,
): Effect.fn.Return<RecoveryDecision, WorkFailure> {
  if (yield* step(() => isMemoryReview(db, turn))) {
    const ended = yield* finishTurnEffect(
      db,
      turn,
      { status: "failed", error: "Memory review interrupted.", interruption: "app" },
      deviceId,
      now,
    );
    return ended?.status === "needs_attention"
      ? { action: "needs_attention", reason: "failed" }
      : { action: "interrupted" };
  }
  if (neverStarted(turn)) {
    yield* requeueTurnEffect(db, turn, now, now, "lease_lost");
    return { action: "requeued" };
  }
  if (turn.status === "stopping" || turn.handoff) {
    const action =
      turn.status === "stopping" && turn.interruption === "stop" ? "cancelled" : "interrupted";
    const input: FinishTurnInput = { status: action };
    const note = interruptionNote(turn.interruption);
    if (action === "interrupted" && note && !turn.handoff) input.resume = note;
    const result = yield* finishTurnEffect(db, turn, input, deviceId, now);
    if (result?.status === "needs_attention")
      return { action: "needs_attention", reason: "uncertain_input" };
    return { action };
  }
  const unconfirmed = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          or(
            and(eq(agentWorkItems.status, "submitted"), eq(agentWorkItems.steered, true)),
            eq(agentWorkItems.status, "uncertain"),
          ),
        ),
      ),
  );
  let reason: TurnAttentionReason | null = null;
  if (turn.recoveries >= maxAutoRecoveries || !turn.autoContinue) reason = "interrupted_again";
  else if (evidence.unfinishedTool && !evidence.unfinishedToolReplayable)
    reason = "unfinished_tool";
  else if (unconfirmed.length) reason = "uncertain_input";
  const stale = () => failWork(new ConflictError("This device no longer runs this turn."));
  if (reason) {
    const changed = yield* step(() =>
      db
        .update(agentTurns)
        .set({
          status: turnMachine.events.needAttention.to,
          attentionReason: reason,
          interruption: "app",
          finishedAt: now,
          ...noLease,
        })
        .where(
          and(
            eq(agentTurns.id, turn.id),
            eq(agentTurns.attempt, turn.attempt),
            eq(agentTurns.leaseDeviceId, deviceId),
            eq(agentTurns.status, turn.status),
            inStates(agentTurns.status, turnMachine.from("needAttention")),
          ),
        )
        .returning({ id: agentTurns.id }),
    );
    if (!changed.length) return yield* stale();
    yield* setItemStatusEffect(
      db,
      unconfirmed.map((item) => item.id),
      "interrupt",
      { reason: "interrupted" },
    );
    yield* chargeUsageEffect(db, turn, now, turn.usage);
    yield* step(() =>
      trackTurnFinished(
        db,
        turn,
        { status: "needs_attention", attentionReason: reason, interruption: "app" },
        now,
      ),
    );
    yield* step(() => setSessionStatus(db, turn.sessionId, "rest", now));
    return { action: "needs_attention", reason };
  }
  const continued = yield* step(() =>
    db
      .update(agentTurns)
      .set({
        status: turnMachine.events.continue.to,
        attempt: turn.attempt + 1,
        // Only a started attempt owns a usage sample and an elapsed-time clock.
        startedAt: null,
        usage: null,
        generation: turn.generation + 1,
        recoveries: turn.recoveries + 1,
        interruption: "app",
        leaseExpiresAt: leaseUntil(now),
      })
      .where(
        and(
          eq(agentTurns.id, turn.id),
          eq(agentTurns.attempt, turn.attempt),
          eq(agentTurns.leaseDeviceId, deviceId),
          eq(agentTurns.status, turn.status),
          inStates(agentTurns.status, turnMachine.from("continue")),
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!continued.length) return yield* stale();
  yield* chargeUsageEffect(db, turn, now, turn.usage);
  yield* step(() =>
    trackTurnFinished(db, turn, { status: "interrupted", interruption: "app" }, now, turn.usage),
  );
  return { action: "continue" };
});
