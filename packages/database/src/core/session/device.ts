import { requireBillingAccess } from "../billing/access";
import { touchDevice } from "../devices/repository";
import type { DatabaseExecutor } from "../executor";
import type { SessionIdentity } from "./identity";
import { workspaceContext } from "./workspace";

export interface DeviceIdentity extends Pick<SessionIdentity, "userId" | "organizationId"> {
  installationId: string;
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
  return touchDevice(db, identity.userId, identity.installationId);
}
