import { inboxItemMachine, turnMachine } from "@substrate/contracts/agent-work";
import type {
  HostFinishInput,
  HostProgressInput,
  HostStartInput,
} from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { turnAnalytics } from "../../analytics";
import { inStates } from "../../machine-sql";
import { hintPresence, hintTurnPresence, isPresent } from "../../presence/presence";
import { setItemStatus, type ItemRow } from "../../queue/items";
import { setSessionStatus } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { reserveRoutineRun } from "../../routines/limits";
import { recordTurnSources } from "../../turns/turn-sources";
import { agentTurns } from "../../turns/turns.schema";
import {
  holds,
  homedTurn,
  liveStatuses,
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
  turn: Pick<TurnRow, "ownerUserId" | "organizationId">,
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
  turn: TurnRow,
  event: keyof typeof turnMachine.events,
  values: Partial<typeof agentTurns.$inferInsert> = {},
) {
  const [updated] = await db
    .update(agentTurns)
    .set({ status: turnMachine.events[event].to, ...values })
    .where(
      and(
        eq(agentTurns.id, turn.id),
        eq(agentTurns.attempt, turn.attempt),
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
  input: Omit<HostStartInput, "organizationId" | "installationId">,
  now = new Date(),
) {
  const { turn, session } = await requireHeldTurnWithSession(db, identity, turnId, input.attempt);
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
  // The status this transaction wrote or read; null when a write found the turn changed.
  let status: TurnRow["status"] | null = turn.status;
  // The turn's submitted items, read once after the drop above; nothing below changes them before
  // the routine check.
  let read: Pick<ItemRow, "id" | "source" | "sourceRef">[] | undefined;
  const submitted = async () =>
    (read ??= await db
      .select({
        id: agentWorkItems.id,
        source: agentWorkItems.source,
        sourceRef: agentWorkItems.sourceRef,
      })
      .from(agentWorkItems)
      .where(and(eq(agentWorkItems.turnId, turn.id), eq(agentWorkItems.status, "submitted"))));
  if (turn.status === "assigned" && turn.attempt === 1) {
    if (!(await submitted()).length) {
      status = await fire(db, turn, "cancel", { finishedAt: now, ...noLease });
      await setSessionStatus(db, turn.sessionId, "rest", now);
      changed(db, turn);
      return { status: status ?? (await statusOf(db, turn.id)) };
    }
  }
  // A routine run's start counts the run, which the routine views show.
  let routineRun = false;
  if (turn.status === "assigned") {
    status = await fire(db, turn, "run", {
      startedAt: turn.startedAt ?? now,
      leaseExpiresAt: leaseUntil(now),
    });
    if (status && !turn.startedAt) {
      const items = (await submitted()).filter((item) => item.source === "routine");
      const ref = items[0]?.sourceRef;
      if (ref?.source === "routine") {
        routineRun = true;
        const reserved = await reserveRoutineRun(
          db,
          ref.routineId,
          turn.userAgentId,
          ref.revision,
          now,
        );
        if (!reserved) {
          status = await fire(db, turn, "cancel", { startedAt: null, finishedAt: now, ...noLease });
          await setItemStatus(
            db,
            items.map((item) => item.id),
            "drop",
            { reason: "routine_ended" },
          );
          await setSessionStatus(db, turn.sessionId, "rest", now);
        }
      }
    }
  }
  const started = status ?? (await statusOf(db, turn.id));
  // Sources of a turn that runs, sent with the start instead of a progress post right after it.
  // The start's hint already refreshes what shows them.
  if (input.sourceMessages?.length && (started === "running" || started === "waiting"))
    await recordTurnSources(db, turn, input.sourceMessages);
  // The turn began to run in this call: its conversations show the agent at work.
  if (turn.status === "assigned" && status === "running") {
    hintPresence(db, [session]);
    const common = await turnAnalytics(db, turn);
    effectsFor(db).track({
      ...common,
      event: "agent_turn_started",
      timestamp: now,
      properties: {
        ...common.properties,
        trigger_types: [...new Set((await submitted()).map((item) => item.source))],
      },
    });
  }
  changed(db, turn, routineRun ? "host-attention" : "host");
  return { status: started };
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
  input: Omit<HostProgressInput, "organizationId" | "installationId">,
  now = new Date(),
) {
  const values: Partial<typeof agentTurns.$inferInsert> = { leaseExpiresAt: leaseUntil(now) };
  if (input.activity !== undefined) values.activity = input.activity;
  if (input.usage) values.usage = input.usage;
  if (input.wrappedUp) values.autoContinue = false;
  // Most posts carry only activity or usage: one guarded update checks what `requireDeviceTurn`
  // and `holds` check, and returns the activity it replaced. Anything else, or a turn the update
  // does not match, takes the full path below.
  if (!input.state && !input.sourceMessages && !input.consumedItemIds.length) {
    const [updated] = await db
      .update(agentTurns)
      .set(values)
      .where(
        homedTurn(
          db,
          identity,
          eq(agentTurns.id, turnId),
          eq(agentTurns.leaseDeviceId, identity.deviceId),
          eq(agentTurns.attempt, input.attempt),
          inArray(agentTurns.status, liveStatuses),
        ),
      )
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
  if (!holds(turn, identity.deviceId, input.attempt)) {
    await consumeEvidence(db, turn, input.consumedItemIds, now);
    return { status: turn.status };
  }
  // Whether the state moved between running and waiting, which changes presence.
  let flipped = false;
  if (input.state === "waiting") flipped = (await fire(db, turn, "wait")) !== null;
  if (input.state === "running" && turn.status === "waiting")
    flipped = (await fire(db, turn, "run")) !== null;
  const [updated] = await db
    .update(agentTurns)
    .set(values)
    .where(
      and(
        eq(agentTurns.id, turn.id),
        eq(agentTurns.attempt, turn.attempt),
        inArray(agentTurns.status, liveStatuses),
      ),
    )
    .returning({ status: agentTurns.status });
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
  // Evidence settles only a turn that needs attention, never the live turn the update matched.
  return { status: updated?.status ?? (await statusOf(db, turn.id)) };
}

export async function finishHeldTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: Omit<HostFinishInput, "organizationId" | "installationId">,
  now = new Date(),
) {
  const { turn, session } = await requireHeldTurnWithSession(db, identity, turnId, input.attempt);
  await receiveInline(db, turn, input.decidedRequestIds);
  const result = await finishTurn(db, turn, input, identity.deviceId, now, { session });
  // A stopping turn left presence when it was stopped.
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
  const turn = await requireHeldTurn(db, identity, turnId, input.attempt);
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
  const { turn, session } = await requireHeldTurnWithSession(db, identity, turnId, input.attempt);
  const decision = await recoverTurn(db, turn, input, identity.deviceId, now);
  // Every recovery of a running or waiting turn ends it, sends it to the owner, or reassigns it.
  if (isPresent(turn.status)) hintPresence(db, [session]);
  changed(db, turn, "host-attention");
  return decision;
}
