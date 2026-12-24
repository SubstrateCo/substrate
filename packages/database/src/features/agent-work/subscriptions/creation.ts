import { eventGroups } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { AgentOwner } from "../queue/sessions";
import type { SubscribingAgent } from "./subscriptions";
import { agentSubscriptions } from "./subscriptions.schema";

export function changed(db: DatabaseExecutor, row: AgentOwner) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(row.ownerUserId),
    domain: "agent-work",
    workOrganizationId: row.organizationId,
  });
}

type Fields = Pick<
  typeof agentSubscriptions.$inferInsert,
  | "scope"
  | "scopeEntityId"
  | "scopeConversationId"
  | "scopeThreadId"
  | "entityTypes"
  | "changedFields"
  | "taskStatus"
  | "stopOnCompletion"
  | "standing"
  | "createdBy"
  | "instructions"
  | "automaticSlot"
  | "expiresAt"
> & { groups?: typeof agentSubscriptions.$inferInsert.groups };

/** The caller resolves access and handles conflicts according to the kind of watch. */
export async function insertSubscription(
  db: DatabaseExecutor,
  agent: SubscribingAgent,
  fields: Fields,
  destination: TurnPlace | undefined,
  now: Date,
) {
  if (agent.kind === "harness" && !destination)
    throw new Error("A harness agent's subscription needs a destination.");
  const delivery =
    agent.kind === "external"
      ? { itemSequence: 0 }
      : {
          destinationConversationId: destination!.conversationId,
          destinationThreadId: destination!.threadId,
        };
  const [row] = await db
    .insert(agentSubscriptions)
    .values({
      ...fields,
      organizationId: agent.organizationId,
      userAgentId: agent.userAgentId,
      agentActorEntityId: agent.agentActorEntityId,
      ownerUserId: agent.ownerUserId,
      groups:
        fields.scope === "conversation" ? ["comments"] : [...new Set(fields.groups ?? eventGroups)],
      status: "active",
      ...delivery,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (row && row.scope !== "responsible") changed(db, row);
  return row;
}
