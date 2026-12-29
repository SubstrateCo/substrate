import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { AccessDeniedError } from "../../errors";
import { requireBillingAccess } from "../billing/access";
import { deviceOrganizationGrants } from "../devices/grants.schema";
import { touchDevice } from "../devices/repository";
import { desktopDevices } from "../devices/schema";
import type { DatabaseExecutor } from "../executor";
import { workspaceContext } from "./workspace";
import { and, eq, exists, isNull, sql, type SQLWrapper } from "drizzle-orm";

export interface DeviceIdentity extends WorkspaceIdentity {
  installationId: string;
  /** Present only after bearer credential verification. */
  deviceId?: string;
  runtimeEpoch?: number;
}

export interface ResolvedDeviceIdentity extends DeviceIdentity {
  deviceId: string;
}

export function deviceGrant(db: DatabaseExecutor, organizationId: string | SQLWrapper) {
  return exists(
    db
      .select({ id: deviceOrganizationGrants.deviceId })
      .from(deviceOrganizationGrants)
      .where(
        and(
          eq(deviceOrganizationGrants.deviceId, desktopDevices.id),
          eq(deviceOrganizationGrants.userId, desktopDevices.userId),
          eq(deviceOrganizationGrants.organizationId, organizationId),
        ),
      ),
  );
}

export function deviceAuthority(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  return and(
    eq(desktopDevices.id, identity.deviceId),
    eq(desktopDevices.userId, identity.userId),
    eq(desktopDevices.installationId, identity.installationId),
    isNull(desktopDevices.revokedAt),
    identity.runtimeEpoch === undefined
      ? undefined
      : eq(desktopDevices.runtimeEpoch, identity.runtimeEpoch),
    deviceGrant(db, identity.organizationId),
  );
}

export async function fenceDeviceClaim(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  const [device] = await db
    .update(desktopDevices)
    .set({ lastSeenAt: sql`greatest(${desktopDevices.lastSeenAt}, now())` })
    .where(deviceAuthority(db, identity))
    .returning({ id: desktopDevices.id });
  if (!device) throw new AccessDeniedError();
}

export async function requireDevice(
  db: DatabaseExecutor,
  identity: DeviceIdentity,
  now = new Date(),
) {
  const { billing } = await workspaceContext(db, {
    userId: identity.userId,
    organizationId: identity.organizationId,
  });
  requireBillingAccess(billing, now);
  if (identity.deviceId) {
    const [device] = await db
      .select()
      .from(desktopDevices)
      .where(deviceAuthority(db, { ...identity, deviceId: identity.deviceId }));
    if (!device) throw new AccessDeniedError();
    await touchDevice(db, identity.userId, device.installationId);
    return device;
  }
  return touchDevice(db, identity.userId, identity.installationId);
}
