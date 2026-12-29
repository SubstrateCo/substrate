import type {
  ApprovePairingInput,
  CreatePairingInput,
  LocalPairDeviceInput,
} from "@substrate/contracts/device-api";

import { AccessDeniedError } from "../../errors";
import { harnessAgent, userAgents } from "../actors/user-agents.schema";
import { user } from "../authentication/schema";
import { inTransaction, type DatabaseExecutor } from "../executor";
import { issueDeviceCredential } from "./credentials";
import { deviceCredentials } from "./credentials.schema";
import {
  deviceOrganizationIds,
  ownedManagedDevice,
  replaceGrants,
  type DeviceLifecycle,
} from "./management";
import { devicePairingRequests } from "./pairing.schema";
import { desktopDevices } from "./schema";
import { deviceSecret, deviceSecretHash } from "./secrets";
import { and, eq, gt, inArray, isNull, notExists, notInArray, or, sql } from "drizzle-orm";

async function pair(
  db: DatabaseExecutor,
  userId: string,
  input: CreatePairingInput,
  approval: ApprovePairingInput,
  lifecycle: DeviceLifecycle,
  preserveLegacyIdentity = false,
) {
  const [owner] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.emailVerified, true), sql`${user.banned} is not true`));
  if (!owner) throw new AccessDeniedError();
  const source = approval.adoptAgentsFromDeviceId
    ? await ownedManagedDevice(db, userId, approval.adoptAgentsFromDeviceId)
    : null;
  const legacySource =
    source?.deviceKind === "desktop_bundled" &&
    source.publicKeyThumbprint === null &&
    source.revokedAt === null;
  const legacyReplacement = legacySource && input.deviceKind === "desktop_bundled";
  if (
    preserveLegacyIdentity &&
    legacyReplacement &&
    source.installationId !== input.installationId
  ) {
    const relocated = await db
      .update(desktopDevices)
      .set({ installationId: input.installationId })
      .where(
        and(
          eq(desktopDevices.id, source.id),
          eq(desktopDevices.userId, userId),
          eq(desktopDevices.installationId, source.installationId),
          eq(desktopDevices.deviceKind, "desktop_bundled"),
          isNull(desktopDevices.publicKeyThumbprint),
          isNull(desktopDevices.revokedAt),
          notExists(
            db
              .select({ id: desktopDevices.id })
              .from(desktopDevices)
              .where(
                and(
                  eq(desktopDevices.userId, userId),
                  eq(desktopDevices.installationId, input.installationId),
                ),
              ),
          ),
        ),
      )
      .returning({ id: desktopDevices.id });
    if (!relocated.length) {
      // A concurrent identical upgrade may already have paired the preserved row.
      const current = await ownedManagedDevice(db, userId, source.id);
      if (
        current.installationId !== input.installationId ||
        current.publicKeyThumbprint !== input.publicKeyThumbprint ||
        current.revokedAt !== null
      )
        throw new AccessDeniedError();
    }
  }
  const values = {
    name: input.name,
    platform: input.platform,
    deviceKind: input.deviceKind,
    protocolVersion: input.protocolVersion,
    runtimeVersion: input.runtimeVersion,
    capabilities: input.capabilities,
    publicKeyThumbprint: input.publicKeyThumbprint,
  };
  const customNameUpdate = approval.name !== undefined ? { customName: approval.name } : {};
  const [device] = await db
    .insert(desktopDevices)
    .values({
      ...values,
      customName: approval.name ?? null,
      userId,
      installationId: input.installationId,
    })
    .onConflictDoUpdate({
      target: [desktopDevices.userId, desktopDevices.installationId],
      set: {
        ...values,
        ...customNameUpdate,
        runtimeEpoch: sql`${desktopDevices.runtimeEpoch} + 1`,
        lastSeenAt: new Date(),
      },
      setWhere: sql`${desktopDevices.revokedAt} is null and (${desktopDevices.publicKeyThumbprint} is null or ${desktopDevices.publicKeyThumbprint} = ${input.publicKeyThumbprint})`,
    })
    .returning();
  if (!device) throw new AccessDeniedError();
  await db
    .update(devicePairingRequests)
    .set({ status: "rejected" })
    .where(
      and(
        eq(devicePairingRequests.deviceId, device.id),
        eq(devicePairingRequests.userId, userId),
        eq(devicePairingRequests.status, "approved"),
      ),
    );
  await db
    .update(deviceCredentials)
    .set({ revokedAt: new Date() })
    .where(eq(deviceCredentials.deviceId, device.id));
  const previousOrganizations = await deviceOrganizationIds(db, device.id);
  await replaceGrants(db, userId, device!.id, approval.organizationIds);
  const removedOrganizations = previousOrganizations.filter(
    (id) => !approval.organizationIds.includes(id),
  );
  if (removedOrganizations.length)
    await lifecycle.organizationsRemoved(db, device.id, removedOrganizations);
  if (source) {
    // A verified replacement of the sole legacy desktop also carries its homeless agents.
    const homeless = legacyReplacement
      ? and(
          harnessAgent,
          isNull(userAgents.homeDeviceId),
          notExists(
            db
              .select({ id: desktopDevices.id })
              .from(desktopDevices)
              .where(
                and(
                  eq(desktopDevices.userId, userId),
                  isNull(desktopDevices.revokedAt),
                  notInArray(desktopDevices.id, [source.id, device.id]),
                ),
              ),
          ),
        )
      : undefined;
    const moved = approval.organizationIds.length
      ? await db
          .update(userAgents)
          .set({ homeDeviceId: device!.id })
          .where(
            and(
              eq(userAgents.userId, userId),
              or(eq(userAgents.homeDeviceId, source.id), homeless),
              inArray(userAgents.organizationId, approval.organizationIds),
              isNull(userAgents.deletedAt),
            ),
          )
          .returning({ id: userAgents.id })
      : [];
    for (const agent of moved) await lifecycle.moved(db, agent.id, device!.id);
  }
  return device!;
}

export function localPairDevice(
  db: DatabaseExecutor,
  userId: string,
  input: LocalPairDeviceInput,
  lifecycle: DeviceLifecycle,
) {
  return inTransaction(db, async (tx) => {
    const device = await pair(
      tx,
      userId,
      input,
      {
        organizationIds: input.organizationIds,
        name: input.customName,
        adoptAgentsFromDeviceId: input.adoptAgentsFromDeviceId,
      },
      lifecycle,
      true,
    );
    return issueDeviceCredential(tx, device);
  });
}

export async function createDevicePairing(db: DatabaseExecutor, input: CreatePairingInput) {
  const deviceCode = deviceSecret("sdp_");
  const userCode = deviceSecret("").slice(0, 12).toUpperCase();
  const expiresAt = new Date(Date.now() + 10 * 60000);
  const [pairing] = await db
    .insert(devicePairingRequests)
    .values({
      descriptor: input,
      userCode,
      deviceCodeHash: await deviceSecretHash(deviceCode),
      expiresAt,
    })
    .returning();
  return {
    pairingId: pairing!.id,
    userCode,
    deviceCode,
    expiresAt: expiresAt.toISOString(),
    intervalSeconds: 5,
  };
}

export async function lookupDevicePairing(db: DatabaseExecutor, userCode: string, userId: string) {
  const [pairing] = await db
    .select()
    .from(devicePairingRequests)
    .where(
      and(
        eq(devicePairingRequests.userCode, userCode),
        gt(devicePairingRequests.expiresAt, new Date()),
      ),
    );
  if (!pairing || (pairing.userId && pairing.userId !== userId)) throw new AccessDeniedError();
  return {
    pairingId: pairing.id,
    descriptor: pairing.descriptor,
    status: pairing.status,
    expiresAt: pairing.expiresAt.toISOString(),
  };
}

export function approveDevicePairing(
  db: DatabaseExecutor,
  userId: string,
  id: string,
  input: ApprovePairingInput,
  lifecycle: DeviceLifecycle,
) {
  return inTransaction(db, async (tx) => {
    const [pairing] = await tx
      .update(devicePairingRequests)
      .set({ status: "approved", userId })
      .where(
        and(
          eq(devicePairingRequests.id, id),
          eq(devicePairingRequests.status, "pending"),
          gt(devicePairingRequests.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!pairing) throw new AccessDeniedError();
    const device = await pair(tx, userId, pairing.descriptor, input, lifecycle);
    await tx
      .update(devicePairingRequests)
      .set({ deviceId: device.id })
      .where(
        and(
          eq(devicePairingRequests.id, id),
          eq(devicePairingRequests.status, "approved"),
          eq(devicePairingRequests.userId, userId),
        ),
      );
    return { deviceId: device.id };
  });
}

export async function rejectDevicePairing(db: DatabaseExecutor, userId: string, id: string) {
  const [row] = await db
    .update(devicePairingRequests)
    .set({ status: "rejected", userId })
    .where(
      and(
        eq(devicePairingRequests.id, id),
        eq(devicePairingRequests.status, "pending"),
        gt(devicePairingRequests.expiresAt, new Date()),
      ),
    )
    .returning({ id: devicePairingRequests.id });
  if (!row) throw new AccessDeniedError();
}

export async function consumeDevicePairing(db: DatabaseExecutor, id: string, deviceCode: string) {
  return inTransaction(db, async (tx) => {
    const [pairing] = await tx
      .update(devicePairingRequests)
      .set({ status: "consumed", consumedAt: new Date() })
      .where(
        and(
          eq(devicePairingRequests.id, id),
          eq(devicePairingRequests.deviceCodeHash, await deviceSecretHash(deviceCode)),
          eq(devicePairingRequests.status, "approved"),
          gt(devicePairingRequests.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!pairing?.deviceId || !pairing.userId) throw new AccessDeniedError();
    const device = await ownedManagedDevice(tx, pairing.userId, pairing.deviceId);
    if (device.revokedAt) throw new AccessDeniedError();
    return issueDeviceCredential(tx, device);
  });
}
