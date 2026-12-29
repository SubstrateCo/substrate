import type {
  ManagedDeviceView,
  UpdateDeviceCapabilitiesInput,
} from "@substrate/contracts/device-api";

import { AccessDeniedError, ConflictError } from "../../errors";
import { inTransaction, type DatabaseExecutor } from "../executor";
import { member } from "../organizations/schema";
import { deviceCredentials } from "./credentials.schema";
import { deviceOrganizationGrants } from "./grants.schema";
import { desktopDevices } from "./schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

export interface DeviceLifecycle {
  revoked(db: DatabaseExecutor, deviceId: string): Promise<void>;
  moved(db: DatabaseExecutor, agentId: string, deviceId: string): Promise<void>;
  organizationsRemoved(
    db: DatabaseExecutor,
    deviceId: string,
    organizationIds: string[],
  ): Promise<void>;
}

export async function ownedManagedDevice(db: DatabaseExecutor, userId: string, deviceId: string) {
  const query = db
    .select()
    .from(desktopDevices)
    .where(and(eq(desktopDevices.userId, userId), eq(desktopDevices.id, deviceId)));
  const [device] = await query;
  if (!device) throw new AccessDeniedError();
  return device;
}

export async function deviceOrganizationIds(db: DatabaseExecutor, deviceId: string) {
  const grants = await db
    .select({ organizationId: deviceOrganizationGrants.organizationId })
    .from(deviceOrganizationGrants)
    .where(eq(deviceOrganizationGrants.deviceId, deviceId));
  return grants.map((grant) => grant.organizationId);
}

export async function replaceGrants(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  organizationIds: string[],
) {
  const memberships = organizationIds.length
    ? await db
        .select({ id: member.organizationId })
        .from(member)
        .where(and(eq(member.userId, userId), inArray(member.organizationId, organizationIds)))
    : [];
  if (memberships.length !== new Set(organizationIds).size) throw new AccessDeniedError();
  await db.delete(deviceOrganizationGrants).where(eq(deviceOrganizationGrants.deviceId, deviceId));
  if (organizationIds.length)
    await db
      .insert(deviceOrganizationGrants)
      .values(organizationIds.map((organizationId) => ({ organizationId, deviceId, userId })));
}

export function replaceDeviceOrganizations(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  organizationIds: string[],
) {
  return inTransaction(db, async (tx) => {
    for (let attempt = 0; ; attempt++) {
      const previous = await ownedManagedDevice(tx, userId, deviceId);
      if (previous.revokedAt) throw new AccessDeniedError();
      const existing = await deviceOrganizationIds(tx, deviceId);
      const removed = existing.filter((id) => !organizationIds.includes(id));
      if (!removed.length && organizationIds.every((id) => existing.includes(id))) return [];
      if (attempt === 3) throw new ConflictError("Device grants changed. Try again.");
      // Fence sessions on grant changes, while retained organizations keep their live turns.
      const [device] = await tx
        .update(desktopDevices)
        .set({ runtimeEpoch: sql`${desktopDevices.runtimeEpoch} + 1` })
        .where(
          and(
            eq(desktopDevices.id, deviceId),
            eq(desktopDevices.userId, userId),
            isNull(desktopDevices.revokedAt),
            eq(desktopDevices.runtimeEpoch, previous.runtimeEpoch),
          ),
        )
        .returning({ id: desktopDevices.id });
      if (!device) continue;
      await replaceGrants(tx, userId, deviceId, organizationIds);
      return removed;
    }
  });
}

export function managedDeviceViewRow(
  device: typeof desktopDevices.$inferSelect,
  organizationIds: string[],
): ManagedDeviceView {
  return {
    userId: device.userId,
    deviceId: device.id,
    name: device.customName ?? device.name,
    reportedName: device.name,
    customName: device.customName,
    platform: device.platform,
    deviceKind: device.deviceKind,
    protocolVersion: device.protocolVersion,
    runtimeVersion: device.runtimeVersion,
    runtimeEpoch: device.runtimeEpoch,
    capabilities: device.capabilities,
    online: !device.revokedAt && Date.now() - device.lastSeenAt.getTime() < 90000,
    revokedAt: device.revokedAt?.toISOString() ?? null,
    organizationIds,
    directEndpoints: device.directEndpoints,
    endpointsObservedAt: device.endpointsObservedAt?.toISOString() ?? null,
  };
}

export async function listManagedDevices(
  db: DatabaseExecutor,
  userId: string,
): Promise<ManagedDeviceView[]> {
  const devices = await db.select().from(desktopDevices).where(eq(desktopDevices.userId, userId));
  const grants = await db
    .select()
    .from(deviceOrganizationGrants)
    .where(eq(deviceOrganizationGrants.userId, userId));
  return devices.map((device) =>
    managedDeviceViewRow(
      device,
      grants.filter((grant) => grant.deviceId === device.id).map((grant) => grant.organizationId),
    ),
  );
}

export async function updateManagedDeviceName(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  customName: string | null,
): Promise<ManagedDeviceView> {
  const [device] = await db
    .update(desktopDevices)
    .set({ customName })
    .where(
      and(
        eq(desktopDevices.id, deviceId),
        eq(desktopDevices.userId, userId),
        isNull(desktopDevices.revokedAt),
      ),
    )
    .returning();
  if (!device) throw new AccessDeniedError();
  return managedDeviceViewRow(device, await deviceOrganizationIds(db, device.id));
}

export function revokeManagedDevice(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  lifecycle: DeviceLifecycle,
) {
  return inTransaction(db, async (tx) => {
    const [device] = await tx
      .update(desktopDevices)
      .set({
        revokedAt: new Date(),
        runtimeEpoch: sql`${desktopDevices.runtimeEpoch} + 1`,
        directEndpoints: [],
        endpointsObservedAt: null,
      })
      .where(and(eq(desktopDevices.id, deviceId), eq(desktopDevices.userId, userId)))
      .returning();
    if (!device) throw new AccessDeniedError();
    await tx
      .update(deviceCredentials)
      .set({ revokedAt: new Date() })
      .where(eq(deviceCredentials.deviceId, deviceId));
    await lifecycle.revoked(tx, deviceId);
  });
}

export async function updateManagedDeviceCapabilities(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  input: UpdateDeviceCapabilitiesInput,
  runtimeEpoch?: number,
) {
  const [device] = await db
    .update(desktopDevices)
    .set({ ...input, endpointsObservedAt: new Date(), lastSeenAt: new Date() })
    .where(
      and(
        eq(desktopDevices.id, deviceId),
        eq(desktopDevices.userId, userId),
        runtimeEpoch === undefined ? undefined : eq(desktopDevices.runtimeEpoch, runtimeEpoch),
        isNull(desktopDevices.revokedAt),
      ),
    )
    .returning();
  if (!device) throw new AccessDeniedError();
  return device;
}
