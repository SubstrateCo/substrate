import { desktopDevices } from "../../core/devices/schema";
import { committedWrite } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { endDeviceLeases } from "../agent-work/host/leases/lease";
import { applicationEvents, type ApplicationEventBus } from "../events";
import { clearMembershipSharingInTransaction } from "../messaging/sharing/connections";
import { and, eq, isNull, notExists, sql } from "drizzle-orm";

type Membership = { db: DatabaseExecutor; userId: string; organizationId: string };
export type MembershipEvents = {
  "membership.created": Membership;
  "membership.deleted": Membership;
};

/** Better Auth has already changed membership. Commit cleanup and its access hints together. */
export const processMembershipChangeWithDevices = committedWrite(
  async (
    db: DatabaseExecutor,
    type: keyof MembershipEvents,
    userId: string,
    organizationId: string,
  ) => {
    await applicationEvents.emit(type, { db, userId, organizationId });
    if (type !== "membership.deleted") return [];

    const membership = db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)));
    const devices = await db
      .update(desktopDevices)
      .set({ runtimeEpoch: sql`${desktopDevices.runtimeEpoch} + 1` })
      .where(
        and(
          eq(desktopDevices.userId, userId),
          isNull(desktopDevices.revokedAt),
          notExists(membership),
        ),
      )
      .returning({ id: desktopDevices.id });
    const now = new Date();
    for (const { id } of devices) await endDeviceLeases(db, id, now, [organizationId]);
    return devices.map(({ id }) => id);
  },
);

export async function processMembershipChange(
  ...args: Parameters<typeof processMembershipChangeWithDevices>
) {
  return { ...(await processMembershipChangeWithDevices(...args)), result: null };
}

export function registerMembershipListeners(bus: ApplicationEventBus) {
  // Rejoining must not revive partner access from an earlier membership.
  bus.on("membership.created", clearSharing);
  bus.on("membership.deleted", clearSharing);
}

async function clearSharing({ db, userId, organizationId }: Membership) {
  await clearMembershipSharingInTransaction(db, userId, organizationId);
}
