import type { ActorType } from "@substrate/contracts/records";

import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { and, eq } from "drizzle-orm";

/** Authors may modify their own messages; people may also modify their own agents' messages. */
export async function canModifyMessage(
  tx: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authorActorEntityId: string,
  actor: { entityId: string; type: ActorType },
) {
  if (authorActorEntityId === actor.entityId) return true;
  if (actor.type !== "human") return false;
  const [owned] = await tx
    .select({ id: userAgents.id })
    .from(actors)
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        eq(actors.organizationId, scope.organizationId),
        eq(actors.entityId, authorActorEntityId),
        eq(actors.type, "agent"),
        eq(userAgents.organizationId, scope.organizationId),
        eq(userAgents.userId, scope.userId),
      ),
    )
    .limit(1);
  return !!owned;
}
