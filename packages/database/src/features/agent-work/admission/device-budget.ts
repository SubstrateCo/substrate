import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { and, eq, sql } from "drizzle-orm";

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

export async function automaticStartAllowed(db: DatabaseExecutor, deviceId: string, now: Date) {
  const [device] = await db
    .select({ id: desktopDevices.id })
    .from(desktopDevices)
    .where(and(eq(desktopDevices.id, deviceId), available(now)));
  return !!device;
}

export async function reserveAutomaticStart(db: DatabaseExecutor, deviceId: string, now: Date) {
  const [reserved] = await db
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
    .returning({ id: desktopDevices.id });
  return !!reserved;
}
