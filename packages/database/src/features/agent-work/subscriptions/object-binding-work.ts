import { userAgents } from "../../../core/actors/user-agents.schema";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { agentObjectBindings } from "./object-bindings.schema";
import { agentSubscriptions } from "./subscriptions.schema";
import { sql } from "drizzle-orm";

/** Probe with an existing host read; hosts without bindings need no retirement write. */
export function hasObjectWorkBindings(identity: ResolvedDeviceIdentity) {
  return sql<boolean>`exists (
    select 1 from ${agentObjectBindings} b
    join ${agentSubscriptions} sub on sub.organization_id=b.organization_id
      and sub.id=b.subscription_id
    join ${userAgents} ua on ua.id=sub.user_agent_id
    where b.organization_id=${identity.organizationId} and b.disabled_reason is null
      and sub.owner_user_id=${identity.userId} and ua.home_device_id=${identity.deviceId}
  )`;
}
