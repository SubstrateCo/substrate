import type { HostCommandBody, HostQuotaInput } from "@substrate/contracts/agent-work/control";

import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { AccessDeniedError } from "../../../errors";
import { and, eq, isNull } from "drizzle-orm";

/** Authorize the reporting home device without storing live ACP data. */
export async function quotaScope(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: HostCommandBody<HostQuotaInput>,
) {
  const owned = and(
    eq(userAgents.id, input.userAgentId),
    eq(userAgents.userId, identity.userId),
    eq(userAgents.organizationId, identity.organizationId),
    eq(userAgents.homeDeviceId, identity.deviceId),
    eq(userAgents.harness, input.harness),
    isNull(userAgents.deletedAt),
  );
  const [agent] = await db.select({ id: userAgents.id }).from(userAgents).where(owned);
  if (!agent) throw new AccessDeniedError();
  return { deviceId: identity.deviceId };
}
