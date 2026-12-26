import { eventGroups } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";

import type { DatabaseExecutor } from "../../../core/executor";
import { hintAgentWork } from "../hints";
import type { SubscribingAgent } from "./subscriptions";
import { agentSubscriptions, type SubscriptionFilter } from "./subscriptions.schema";

type Fields = Pick<
  typeof agentSubscriptions.$inferInsert,
  | "scope"
  | "scopeEntityId"
  | "scopeConversationId"
  | "scopeThreadId"
  | "entityTypes"
  | "mode"
  | "createdBy"
  | "instructions"
  | "automaticSlot"
  | "expiresAt"
> & { filter?: Partial<SubscriptionFilter> };

export function subscriptionFilter(
  {
    groups,
    actions,
    changedFields,
    taskStatus,
    rootMessagesOnly,
  }: Partial<SubscriptionFilter> = {},
  current?: SubscriptionFilter,
): SubscriptionFilter {
  return {
    ...current,
    ...(actions && { actions: [...new Set(actions)] }),
    groups: groups ? [...new Set(groups)] : (current?.groups ?? [...eventGroups]),
    changedFields: changedFields ? [...new Set(changedFields)] : (current?.changedFields ?? []),
    taskStatus: taskStatus === undefined ? (current?.taskStatus ?? null) : taskStatus,
    rootMessagesOnly: rootMessagesOnly ?? current?.rootMessagesOnly ?? false,
  };
}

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
  const filter = subscriptionFilter(fields.filter);
  if (fields.scope === "conversation") filter.groups = ["comments"];
  const [row] = await db
    .insert(agentSubscriptions)
    .values({
      ...fields,
      organizationId: agent.organizationId,
      userAgentId: agent.userAgentId,
      agentActorEntityId: agent.agentActorEntityId,
      ownerUserId: agent.ownerUserId,
      filter,
      status: "active",
      ...delivery,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (row && row.scope !== "responsible") hintAgentWork(db, row);
  return row;
}
