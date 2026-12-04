import {
  inboxItemMachine,
  triggerRegistry,
  type InboxStatus,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { AccessDeniedError } from "../../../../errors";
import { inStates } from "../../machine-sql";
import {
  claimableStatuses,
  setItemStatus,
  steerableSources,
  type ItemRow,
} from "../../queue/items";
import type { SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { stopTurns } from "../../turns/stop";
import { agentTurns } from "../../turns/turns.schema";
import { deviceTurnCap } from "../claims/claim";
import { availableAgentSlots } from "../claims/execution-slots";
import { liveStatuses, requireDeviceTurn, requireHeldTurn, type TurnRow } from "../held-turn";
import { settleUncertainTurn } from "../lifecycle/uncertain";
import { hostItems } from "../views";
import { and, eq, inArray, lte } from "drizzle-orm";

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

export async function steerTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: SteerInput,
  now = new Date(),
) {
  const { items, waiting } = await steerTurnWithChanges(db, identity, turnId, input, now);
  return { items, waiting };
}

export function steeringDeviceTurns(db: DatabaseExecutor, deviceId: string) {
  return db
    .select({ sessionId: agentTurns.sessionId })
    .from(agentTurns)
    .where(and(eq(agentTurns.leaseDeviceId, deviceId), inArray(agentTurns.status, liveStatuses)));
}

export async function steerTurnWithChanges(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  input: SteerInput,
  now = new Date(),
  liveDeviceTurns?: { sessionId: string }[],
) {
  const turn = await requireHeldTurn(db, identity, turnId, input.attempt);
  const rows = await db
    .select({ item: agentWorkItems, session: agentSessions })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(
      and(
        eq(agentWorkItems.userAgentId, turn.userAgentId),
        eq(agentWorkItems.organizationId, turn.organizationId),
        inArray(agentWorkItems.source, steerableSources),
        inArray(agentWorkItems.status, claimableStatuses),
        lte(agentWorkItems.availableAt, now),
      ),
    )
    .orderBy(agentWorkItems.availableAt, agentWorkItems.id);
  const deviceTurns = liveDeviceTurns ?? (await steeringDeviceTurns(db, identity.deviceId));
  const atCapacity =
    deviceTurns.length >= deviceTurnCap ||
    (await availableAgentSlots(db, turn.userAgentId)).length === 0;
  const waiting = rows.filter(
    ({ item, session }) =>
      session.id === turn.sessionId ||
      (atCapacity &&
        item.lane === "owner" &&
        item.source !== "thread_context" &&
        !deviceTurns.some((live) => live.sessionId === session.id)),
  );
  const [rotation] = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.sessionId, turn.sessionId),
        eq(agentWorkItems.source, "epoch"),
        inArray(agentWorkItems.status, claimableStatuses),
      ),
    )
    .limit(1);
  const eligible: string[] = [];
  const hold: string[] = [];
  const passive: string[] = [];
  const ownerWaiting: ItemRow[] = [];
  for (const { item, session } of waiting) {
    if (joins(turn, item, session, input, Boolean(rotation))) eligible.push(item.id);
    else if (item.source === "thread_context") passive.push(item.id);
    else if (item.lane === "owner") {
      ownerWaiting.push(item);
      if (!item.held) hold.push(item.id);
    }
  }
  const submitted = eligible.length
    ? await db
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
            eq(agentWorkItems.status, "pending"),
            inStates(agentWorkItems.status, inboxItemMachine.from("submit")),
          ),
        )
        .returning()
    : [];
  const steered = new Map(submitted.map((item) => [item.id, item]));
  const preempts =
    turn.kind === "unattended" &&
    !turn.handoff &&
    ownerWaiting.some((item) => now.getTime() - item.availableAt.getTime() >= ownerPreemptGraceMs);
  const stopped = preempts ? await stopTurns(db, eq(agentTurns.id, turn.id), "owner") : [];
  await setItemStatus(db, passive, "drop", { reason: "not_steerable" });
  if (hold.length)
    await db
      .update(agentWorkItems)
      .set({ held: true })
      .where(
        and(inArray(agentWorkItems.id, hold), inArray(agentWorkItems.status, claimableStatuses)),
      );
  if (steered.size || hold.length)
    effectsFor(db).hint({ audience: realtimeKeys.user(turn.ownerUserId), domain: "agent-work" });
  const items = eligible.flatMap((id) => {
    const item = steered.get(id);
    return item ? [item] : [];
  });
  return {
    items: await hostItems(db, items),
    waiting: ownerWaiting.length > 0,
    changed: steered.size > 0 || stopped.length > 0,
  };
}

export type SteerResult = "delivered" | "undelivered" | "uncertain" | "inaccessible";

export async function reportSteer(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  itemId: string,
  input: { turnId: string; attempt: number; result: SteerResult },
  now = new Date(),
): Promise<{ status: InboxStatus | null }> {
  const turn = await requireDeviceTurn(db, identity, input.turnId);
  if (turn.attempt !== input.attempt) return { status: null };
  const mine = and(
    eq(agentWorkItems.id, itemId),
    eq(agentWorkItems.turnId, turn.id),
    eq(agentWorkItems.steered, true),
  );
  const [item] = await db.select().from(agentWorkItems).where(mine);
  if (!item) throw new AccessDeniedError();
  if (input.result === "undelivered") {
    await db
      .update(agentWorkItems)
      .set({
        status: inboxItemMachine.events.revertSteer.to,
        steered: false,
        turnId: null,
        reason: null,
      })
      .where(and(mine, inStates(agentWorkItems.status, inboxItemMachine.from("revertSteer"))));
    await settleUncertainTurn(db, turn.id, now);
  } else if (input.result === "uncertain")
    await db
      .update(agentWorkItems)
      .set({
        status: inboxItemMachine.events.unconfirm.to,
        held: false,
        reason: "steer_unconfirmed",
      })
      .where(and(mine, inStates(agentWorkItems.status, inboxItemMachine.from("unconfirm"))));
  else if (input.result === "inaccessible") {
    await setItemStatus(db, [item.id], "drop", { reason: "source_inaccessible" });
    await settleUncertainTurn(db, turn.id, now);
  }
  if (input.result !== "delivered")
    effectsFor(db).hint({ audience: realtimeKeys.user(turn.ownerUserId), domain: "agent-work" });
  const [current] = await db
    .select({ status: agentWorkItems.status })
    .from(agentWorkItems)
    .where(eq(agentWorkItems.id, itemId));
  return { status: current?.status ?? null };
}
