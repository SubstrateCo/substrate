import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { AccessDeniedError } from "../../errors";
import { requireBillingAccess } from "../billing/access";
import { deviceOrganizationGrants } from "../devices/grants.schema";
import { touchDevice } from "../devices/repository";
import { desktopDevices } from "../devices/schema";
import type { DatabaseExecutor } from "../executor";
import { workspaceContext } from "./workspace";
import { and, eq, isNull } from "drizzle-orm";

export interface DeviceIdentity extends WorkspaceIdentity {
  installationId: string;
  /** Present only after bearer credential verification. */
  deviceId?: string;
  runtimeEpoch?: number;
}

export interface ResolvedDeviceIdentity extends DeviceIdentity {
  deviceId: string;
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
      .select({ device: desktopDevices })
      .from(desktopDevices)
      .innerJoin(
        deviceOrganizationGrants,
        and(
          eq(deviceOrganizationGrants.deviceId, desktopDevices.id),
          eq(deviceOrganizationGrants.userId, desktopDevices.userId),
          eq(deviceOrganizationGrants.organizationId, identity.organizationId),
        ),
      )
      .where(
        and(
          eq(desktopDevices.id, identity.deviceId),
          eq(desktopDevices.userId, identity.userId),
          eq(desktopDevices.installationId, identity.installationId),
          isNull(desktopDevices.revokedAt),
          identity.runtimeEpoch === undefined
            ? undefined
            : eq(desktopDevices.runtimeEpoch, identity.runtimeEpoch),
        ),
      );
    if (!device) throw new AccessDeniedError();
    return touchDevice(db, identity.userId, device.device.installationId);
  }
  return touchDevice(db, identity.userId, identity.installationId);
}
