import {
  inboxItemMachine,
  turnMachine,
  type TurnInterruption,
  type TurnStatus,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { trackTurnStopRequested } from "../analytics";
import { liveStatuses, type TurnRow } from "../host/held-turn";
import { neverStarted, requeueTurnEffect } from "../host/lifecycle/recovery";
import { inStates } from "../machine-sql";
import { hintTurnPresence, isPresent } from "../presence/presence";
import { claimableStatuses, setItemStatusEffect } from "../queue/items";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRoutines } from "../routines/routines.schema";
import { deleteAgentSubscriptions } from "../subscriptions/subscriptions";
import { runWorkflow, step } from "../workflow";
import { agentTurns } from "./turns.schema";
import { and, eq, getTableColumns, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

export const dropContinuationsEffect = Effect.fn("dropContinuations")(function* (
  db: DatabaseExecutor,
  turns: Pick<TurnRow, "id" | "sessionId" | "goalTurnId">[],
) {
  if (!turns.length) return;
  yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events.drop.to, reason: "turn_stopped" })
      .where(
        and(
          inArray(
            agentWorkItems.sessionId,
            turns.map((turn) => turn.sessionId),
          ),
          inArray(agentWorkItems.status, claimableStatuses),
          inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
          inArray(agentWorkItems.source, ["self_wake", "recovery", "epoch"]),
          or(
            and(
              eq(agentWorkItems.source, "epoch"),
              or(
                isNull(agentWorkItems.goalTurnId),
                inArray(
                  agentWorkItems.goalTurnId,
                  turns.map((turn) => turn.goalTurnId ?? turn.id),
                ),
              ),
            ),
            inArray(
              sql`coalesce(${agentWorkItems.sourceRef}->>'setInTurnId', ${agentWorkItems.sourceRef}->>'turnId')`,
              turns.map((turn) => turn.id),
            ),
          ),
        ),
      ),
  );
});

export function stopTurns(...args: Parameters<typeof stopTurnsWorkflow>) {
  return runWorkflow(stopTurnsWorkflow(...args));
}

export const stopTurnsWorkflow = Effect.fn("stopTurns")(function* (
  db: DatabaseExecutor,
  where: SQL | undefined,
  interruption: TurnInterruption,
) {
  const now = new Date();
  const stopped = yield* step(() =>
    db
      .update(agentTurns)
      .set({ status: turnMachine.events.stop.to, interruption })
      .where(
        and(
          where,
          inStates(agentTurns.status, turnMachine.from("stop")),
          or(
            ne(agentTurns.status, "stopping"),
            interruption === "stop"
              ? sql`${agentTurns.interruption} is distinct from 'stop'`
              : undefined,
          ),
        ),
      )
      .returning({
        ...getTableColumns(agentTurns),
        previous: sql<TurnStatus>`old.status`,
      }),
  );
  if (interruption === "stop") yield* dropContinuationsEffect(db, stopped);
  for (const turn of stopped) {
    trackTurnStopRequested(db, turn, now);
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      workOrganizationId: turn.organizationId,
    });
  }
  yield* step(() =>
    hintTurnPresence(
      db,
      stopped.filter((turn) => isPresent(turn.previous)),
    ),
  );
  return stopped;
});

export function endAgentTurns(...args: Parameters<typeof endAgentTurnsWorkflow>) {
  return runWorkflow(endAgentTurnsWorkflow(...args));
}

const endAgentTurnsWorkflow = Effect.fn("endAgentTurns")(function* (
  db: DatabaseExecutor,
  userAgentId: string,
  now = new Date(),
) {
  const live: TurnRow[] = yield* step(() =>
    db
      .select()
      .from(agentTurns)
      .where(
        and(eq(agentTurns.userAgentId, userAgentId), inArray(agentTurns.status, liveStatuses)),
      ),
  );
  const waiting = live.filter(neverStarted);
  const started = live.filter((turn) => !waiting.includes(turn));
  for (const turn of waiting) {
    const requeued = yield* requeueTurnEffect(db, turn, now, now);
    if (!requeued) started.push(turn);
  }
  if (started.length)
    yield* stopTurnsWorkflow(
      db,
      inArray(
        agentTurns.id,
        started.map((turn) => turn.id),
      ),
      "stop",
    );
  if (live.length)
    effectsFor(db).hint({
      audience: realtimeKeys.user(live[0]!.ownerUserId),
      domain: "agent-work",
      workOrganizationId: live[0]!.organizationId,
    });
  return live.length;
});

export function endDeletedAgentWork(...args: Parameters<typeof endDeletedAgentWorkWorkflow>) {
  return runWorkflow(endDeletedAgentWorkWorkflow(...args));
}

const endDeletedAgentWorkWorkflow = Effect.fn("endDeletedAgentWork")(function* (
  db: DatabaseExecutor,
  userAgentId: string,
  now = new Date(),
) {
  yield* endAgentTurnsWorkflow(db, userAgentId, now);
  const open = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.userAgentId, userAgentId),
          inArray(agentWorkItems.status, claimableStatuses),
        ),
      ),
  );
  yield* setItemStatusEffect(
    db,
    open.map((item) => item.id),
    "drop",
    { reason: "agent_deleted" },
  );
  const attention = yield* step(() =>
    db
      .update(agentTurns)
      .set({ status: turnMachine.events.dismiss.to, finishedAt: now })
      .where(
        and(
          eq(agentTurns.userAgentId, userAgentId),
          inStates(agentTurns.status, turnMachine.from("dismiss")),
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (attention.length) {
    const held = yield* step(() =>
      db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(
            inArray(
              agentWorkItems.turnId,
              attention.map((turn) => turn.id),
            ),
            inArray(agentWorkItems.status, ["submitted", "uncertain"]),
          ),
        ),
    );
    yield* setItemStatusEffect(
      db,
      held.map((item) => item.id),
      "dismiss",
      { reason: "agent_deleted" },
    );
  }
  yield* step(() =>
    db
      .update(agentRoutines)
      .set({ enabled: false, pauseReason: "owner", pausedAt: now, updatedAt: now })
      .where(eq(agentRoutines.userAgentId, userAgentId)),
  );
  yield* step(() => deleteAgentSubscriptions(db, userAgentId));
});
