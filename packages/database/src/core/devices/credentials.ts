import { AccessDeniedError } from "../../errors";
import { user } from "../authentication/schema";
import { inTransaction, type DatabaseExecutor } from "../executor";
import { deviceCredentials } from "./credentials.schema";
import { deviceOrganizationIds } from "./management";
import { desktopDevices } from "./schema";
import { deviceSecret, deviceSecretHash } from "./secrets";
import { and, eq, gt, isNull, sql } from "drizzle-orm";

export async function issueDeviceCredential(
  db: DatabaseExecutor,
  device: typeof desktopDevices.$inferSelect,
  familyId: string = crypto.randomUUID(),
) {
  const deviceAccessToken = deviceSecret("sda_");
  const deviceRefreshToken = deviceSecret("sdr_");
  const accessExpiresAt = new Date(Date.now() + 15 * 60000);
  const refreshExpiresAt = new Date(Date.now() + 30 * 86400000);
  await db.insert(deviceCredentials).values({
    deviceId: device.id,
    familyId,
    accessTokenHash: await deviceSecretHash(deviceAccessToken),
    refreshTokenHash: await deviceSecretHash(deviceRefreshToken),
    accessExpiresAt,
    refreshExpiresAt,
  });
  return {
    userId: device.userId,
    deviceId: device.id,
    deviceAccessToken,
    deviceRefreshToken,
    accessExpiresAt: accessExpiresAt.toISOString(),
    refreshExpiresAt: refreshExpiresAt.toISOString(),
    runtimeEpoch: device.runtimeEpoch,
    organizationIds: await deviceOrganizationIds(db, device.id),
  };
}

export async function verifyDeviceAccessToken(db: DatabaseExecutor, token: string) {
  const [row] = await db
    .select({ device: desktopDevices, expiresAt: deviceCredentials.accessExpiresAt })
    .from(deviceCredentials)
    .innerJoin(desktopDevices, eq(desktopDevices.id, deviceCredentials.deviceId))
    .innerJoin(user, eq(user.id, desktopDevices.userId))
    .where(
      and(
        eq(deviceCredentials.accessTokenHash, await deviceSecretHash(token)),
        isNull(deviceCredentials.revokedAt),
        isNull(deviceCredentials.rotatedAt),
        gt(deviceCredentials.accessExpiresAt, new Date()),
        isNull(desktopDevices.revokedAt),
        eq(user.emailVerified, true),
        sql`${user.banned} is not true`,
        sql`not exists (select 1 from ${deviceCredentials} family where family.family_id = ${deviceCredentials.familyId} and family.revoked_at is not null)`,
      ),
    );
  if (!row) throw new AccessDeniedError();
  return { ...row.device, accessExpiresAt: row.expiresAt };
}

export async function rotateDeviceCredential(
  db: DatabaseExecutor,
  token: string,
  onRevoked?: (deviceId: string) => void,
) {
  let revokedDeviceId: string | undefined;
  // Return failure after committing reuse revocation; throwing inside would roll it back.
  const result = await inTransaction(db, async (tx) => {
    const hash = await deviceSecretHash(token);
    const [found] = await tx
      .select()
      .from(deviceCredentials)
      .where(eq(deviceCredentials.refreshTokenHash, hash));
    if (!found) return null;
    const [credential] = await tx
      .update(deviceCredentials)
      .set({ rotatedAt: new Date() })
      .where(
        and(
          eq(deviceCredentials.id, found.id),
          isNull(deviceCredentials.rotatedAt),
          isNull(deviceCredentials.revokedAt),
          gt(deviceCredentials.refreshExpiresAt, new Date()),
        ),
      )
      .returning();
    if (!credential) {
      // Any revoked ancestor fences descendants, including a concurrently issued one.
      revokedDeviceId = found.deviceId;
      await tx
        .update(deviceCredentials)
        .set({ revokedAt: new Date() })
        .where(eq(deviceCredentials.familyId, found.familyId));
      return null;
    }
    const [device] = await tx
      .select({ device: desktopDevices })
      .from(desktopDevices)
      .innerJoin(user, eq(user.id, desktopDevices.userId))
      .where(
        and(
          eq(desktopDevices.id, found.deviceId),
          isNull(desktopDevices.revokedAt),
          eq(user.emailVerified, true),
          sql`${user.banned} is not true`,
          sql`not exists (select 1 from ${deviceCredentials} family where family.family_id = ${credential.familyId} and family.revoked_at is not null)`,
        ),
      );
    if (!device) return null;
    return issueDeviceCredential(tx, device.device, credential.familyId);
  });
  if (revokedDeviceId) onRevoked?.(revokedDeviceId);
  if (!result) throw new AccessDeniedError();
  return result;
}
