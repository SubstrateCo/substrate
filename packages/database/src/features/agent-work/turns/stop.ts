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
import { neverStarted, requeueTurn } from "../host/lifecycle/recovery";
import { inStates } from "../machine-sql";
import { hintTurnPresence, isPresent } from "../presence/presence";
import { claimableStatuses, setItemStatus } from "../queue/items";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRoutines } from "../routines/routines.schema";
import { deleteAgentSubscriptions } from "../subscriptions/subscriptions";
import { agentTurns } from "./turns.schema";
import { and, eq, getTableColumns, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";

export async function dropContinuations(
  db: DatabaseExecutor,
  turns: Pick<TurnRow, "id" | "sessionId" | "goalTurnId">[],
) {
  if (!turns.length) return;
  await db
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
    );
}

export async function stopTurns(
  db: DatabaseExecutor,
  where: SQL | undefined,
  interruption: TurnInterruption,
) {
  const now = new Date();
  const stopped = await db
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
    });
  if (interruption === "stop") await dropContinuations(db, stopped);
  for (const turn of stopped) {
    trackTurnStopRequested(db, turn, now);
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      workOrganizationId: turn.organizationId,
    });
  }
  await hintTurnPresence(
    db,
    stopped.filter((turn) => isPresent(turn.previous)),
  );
  return stopped;
}

export async function endAgentTurns(db: DatabaseExecutor, userAgentId: string, now = new Date()) {
  const live: TurnRow[] = await db
    .select()
    .from(agentTurns)
    .where(and(eq(agentTurns.userAgentId, userAgentId), inArray(agentTurns.status, liveStatuses)));
  const waiting = live.filter(neverStarted);
  for (const turn of waiting) await requeueTurn(db, turn, now, now);
  const started = live.filter((turn) => !waiting.includes(turn));
  if (started.length)
    await stopTurns(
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
}

export async function endDeletedAgentWork(
  db: DatabaseExecutor,
  userAgentId: string,
  now = new Date(),
) {
  await endAgentTurns(db, userAgentId, now);
  const open = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.userAgentId, userAgentId),
        inArray(agentWorkItems.status, claimableStatuses),
      ),
    );
  await setItemStatus(
    db,
    open.map((item) => item.id),
    "drop",
    { reason: "agent_deleted" },
  );
  const attention = await db
    .update(agentTurns)
    .set({ status: turnMachine.events.dismiss.to, finishedAt: now })
    .where(
      and(
        eq(agentTurns.userAgentId, userAgentId),
        inStates(agentTurns.status, turnMachine.from("dismiss")),
      ),
    )
    .returning({ id: agentTurns.id });
  if (attention.length) {
    const held = await db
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
      );
    await setItemStatus(
      db,
      held.map((item) => item.id),
      "dismiss",
      { reason: "agent_deleted" },
    );
  }
  await db
    .update(agentRoutines)
    .set({ enabled: false, updatedAt: now })
    .where(eq(agentRoutines.userAgentId, userAgentId));
  await deleteAgentSubscriptions(db, userAgentId);
}
