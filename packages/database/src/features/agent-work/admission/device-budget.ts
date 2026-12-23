import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step } from "../workflow";
import { ownerRequestedItemPredicate } from "./activity";
import { and, count, eq, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";

// One device-wide bucket. A short burst can use both background slots, then
// each completed interval restores one start. Claims never spend an allowance.
export const automaticBurst = 6;
export const refillMs = 10_000;

export function nextAutomaticStart() {
  return sql<Date | null>`${desktopDevices.automaticFullAt} - ${(automaticBurst - 1) * refillMs} * interval '1 millisecond'`;
}

function available(now: Date) {
  return sql`(${desktopDevices.automaticFullAt} is null or ${nextAutomaticStart()} <= ${now.toISOString()}::timestamptz)`;
}

export const automaticClaimCapacity = Effect.fn("automaticClaimCapacity")(function* (
  db: DatabaseExecutor,
  deviceId: string,
  now: Date,
) {
  // Assignments await their start reservation. Count them across all workspaces on the device.
  const requested = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(and(eq(agentWorkItems.turnId, agentTurns.id), ownerRequestedItemPredicate()));
  const assigned = db
    .select({ total: count() })
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.leaseDeviceId, deviceId),
        eq(agentTurns.status, "assigned"),
        eq(agentTurns.attempt, 1),
        notExists(requested),
      ),
    );
  const [device] = yield* step(() =>
    db
      .select({
        fullAt: desktopDevices.automaticFullAt,
        assigned: sql`(${assigned})`.mapWith(Number),
      })
      .from(desktopDevices)
      .where(and(eq(desktopDevices.id, deviceId), available(now))),
  );
  if (!device) return 0;
  const debt = Math.max(0, (device.fullAt?.getTime() ?? 0) - now.getTime());
  return Math.max(0, automaticBurst - Math.ceil(debt / refillMs) - device.assigned);
});

export const reserveAutomaticStartEffect = Effect.fn("reserveAutomaticStartEffect")(function* (
  db: DatabaseExecutor,
  deviceId: string,
  now: Date,
) {
  const [reserved] = yield* step(() =>
    db
      .update(desktopDevices)
      .set({
        automaticFullAt: sql`greatest(${desktopDevices.automaticFullAt}, ${now.toISOString()}::timestamptz) + ${refillMs} * interval '1 millisecond'`,
      })
      .where(
        and(
          eq(desktopDevices.id, deviceId),
          eq(desktopDevices.backgroundPaused, false),
          available(now),
        ),
      )
      .returning({ id: desktopDevices.id }),
  );
  return !!reserved;
});

export function reserveAutomaticStart(...args: Parameters<typeof reserveAutomaticStartEffect>) {
  return runWorkflow(reserveAutomaticStartEffect(...args));
}
