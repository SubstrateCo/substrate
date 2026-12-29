import { AccessDeniedError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import { desktopDevices } from "./schema";
import { and, eq, getTableColumns, gt, isNull, lte, or, sql, type SQL } from "drizzle-orm";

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
  runtimeEpoch?: number,
  fence?: SQL,
) {
  const epoch =
    runtimeEpoch === undefined ? undefined : eq(desktopDevices.runtimeEpoch, runtimeEpoch);
  const stale = sql`${desktopDevices.lastSeenAt} < now() - interval '30 seconds'`;
  const owned = db.$with("owned_device").as(
    db
      .select({
        ...getTableColumns(desktopDevices),
        needsFence: sql<boolean>`${fence ?? sql`false`}`.as("needs_fence"),
      })
      .from(desktopDevices)
      .where(and(ownedDevice(userId, installationId), guard, epoch)),
  );
  const touched = db.$with("touched_device").as(
    db
      .update(desktopDevices)
      .set({ lastSeenAt: sql`greatest(${desktopDevices.lastSeenAt}, now())` })
      .where(
        and(
          eq(
            desktopDevices.id,
            sql`(select id from ${owned} where needs_fence or last_seen_at < now() - interval '30 seconds')`,
          ),
          ownedDevice(userId, installationId),
          epoch,
          or(stale, fence && sql`(select needs_fence from ${owned})`),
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
  const [row] = await db.with(owned, touched).select().from(owned);
  if (!row) throw new AccessDeniedError();
  const { needsFence: _, ...device } = row;
  return device;
}

export async function findDevice(db: DatabaseExecutor, userId: string, installationId: string) {
  const [device] = await db
    .select()
    .from(desktopDevices)
    .where(ownedDevice(userId, installationId));
  return device ?? null;
}
