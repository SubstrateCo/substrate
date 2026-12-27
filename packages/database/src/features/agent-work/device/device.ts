import { activeActorCondition } from "../../../core/actors/access";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { DeviceIdentity } from "../../../core/session/device";
import { and, eq } from "drizzle-orm";

export function homedAgentIds(db: DatabaseExecutor, identity: DeviceIdentity, deviceId: string) {
  return db
    .select({ id: userAgents.id })
    .from(userAgents)
    .innerJoin(actors, eq(actors.userAgentId, userAgents.id))
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.homeDeviceId, deviceId),
        eq(actors.organizationId, identity.organizationId),
        activeActorCondition(),
      ),
    );
}
