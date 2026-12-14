import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { runWorkflow, step } from "../workflow";
import { and, eq, sql } from "drizzle-orm";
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

export const automaticStartAllowedEffect = Effect.fn("automaticStartAllowedEffect")(function* (
  db: DatabaseExecutor,
  deviceId: string,
  now: Date,
) {
  const [device] = yield* step(() =>
    db
      .select({ id: desktopDevices.id })
      .from(desktopDevices)
      .where(and(eq(desktopDevices.id, deviceId), available(now))),
  );
  return !!device;
});

export function automaticStartAllowed(...args: Parameters<typeof automaticStartAllowedEffect>) {
  return runWorkflow(automaticStartAllowedEffect(...args));
}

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
