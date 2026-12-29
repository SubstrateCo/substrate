import { AccessDeniedError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import { desktopDevices } from "./schema";
import { and, eq, gt, isNull, lte, sql, type SQL } from "drizzle-orm";

/** A desktop is online while it was seen within this window. */
export const deviceOnlineMs = 90_000;
export const deviceOnline = sql<boolean>`(${desktopDevices.revokedAt} is null and ${desktopDevices.lastSeenAt} > now() - interval '90 seconds')`;
/** User-configured name when set, otherwise the device's reported name. */
export const deviceDisplayName = sql<string>`coalesce(${desktopDevices.customName}, ${desktopDevices.name})`;

/**
 * The owners of desktops whose online window ended in `(from, to]`: their agent status changed
 * by time alone. The server's periodic sweep hints them.
 */
export async function devicesWentOffline(db: DatabaseExecutor, from: Date, to: Date) {
  const rows = await db
    .selectDistinct({ userId: desktopDevices.userId })
    .from(desktopDevices)
    .where(
      and(
        isNull(desktopDevices.revokedAt),
        gt(desktopDevices.lastSeenAt, new Date(from.getTime() - deviceOnlineMs)),
        lte(desktopDevices.lastSeenAt, new Date(to.getTime() - deviceOnlineMs)),
      ),
    );
  return rows.map((row) => row.userId);
}

export async function registerDevice(
  db: DatabaseExecutor,
  userId: string,
  input: { installationId: string; name: string; platform: string },
) {
  const [device] = await db
    .insert(desktopDevices)
    .values({ userId, ...input })
    .onConflictDoUpdate({
      target: [desktopDevices.userId, desktopDevices.installationId],
      set: { name: input.name, platform: input.platform, lastSeenAt: sql`now()` },
      setWhere: isNull(desktopDevices.revokedAt),
    })
    .returning();
  if (!device) throw new AccessDeniedError();
  return device;
}

const ownedDevice = (userId: string, installationId: string) =>
  and(
    eq(desktopDevices.userId, userId),
    eq(desktopDevices.installationId, installationId),
    isNull(desktopDevices.revokedAt),
  );

export function deviceTouch(
  db: DatabaseExecutor,
  userId: string,
  installationId: string,
  guard?: SQL,
) {
  const owned = db.$with("owned_device").as(
    db
      .select()
      .from(desktopDevices)
      .where(and(ownedDevice(userId, installationId), guard)),
  );
  const touched = db.$with("touched_device").as(
    db
      .update(desktopDevices)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          eq(
            desktopDevices.id,
            sql`(select id from ${owned} where last_seen_at < now() - interval '30 seconds')`,
          ),
          sql`${desktopDevices.lastSeenAt} < now() - interval '30 seconds'`,
        ),
      )
      .returning({ id: desktopDevices.id }),
  );
  // The data-changing CTE runs even when the final select only reads the owned device.
  // Keep its current-row predicate: another heartbeat may refresh it while this write waits.
  return { owned, touched };
}

export async function touchDevice(db: DatabaseExecutor, userId: string, installationId: string) {
  const { owned, touched } = deviceTouch(db, userId, installationId);
  const [device] = await db.with(owned, touched).select().from(owned);
  if (!device) throw new AccessDeniedError();
  return device;
}

export async function findDevice(db: DatabaseExecutor, userId: string, installationId: string) {
  const [device] = await db
    .select()
    .from(desktopDevices)
    .where(ownedDevice(userId, installationId));
  return device ?? null;
}
