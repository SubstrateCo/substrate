import {
  demotedSubscriptionLevel,
  parseSessionKey,
  sessionKeys,
  subscriptionNoise,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentRequests } from "../requests/requests.schema";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, desc, eq, gt, isNotNull } from "drizzle-orm";

function hintOwner(db: DatabaseExecutor, ownerUserId: string) {
  effectsFor(db).hint({ audience: realtimeKeys.user(ownerUserId), domain: "agent-work" });
}

/**
 * Lowers a subscription's level one step when the owner declined its last proposals, counted
 * since its last level change. Called when the owner declines a proposal.
 */
export async function demoteIfDeclined(
  db: DatabaseExecutor,
  request: { userAgentId: string; sessionKey: string },
  now: Date,
) {
  const key = parseSessionKey(request.sessionKey);
  if (key?.kind !== "subscription") return;
  const [subscription] = await db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.id, key.id),
        eq(agentSubscriptions.userAgentId, request.userAgentId),
      ),
    );
  const lower = subscription && demotedSubscriptionLevel(subscription.level);
  if (!subscription || !lower) return;
  const decided = await db
    .select({ outcome: agentRequests.outcome })
    .from(agentRequests)
    .where(
      and(
        eq(agentRequests.userAgentId, subscription.userAgentId),
        eq(agentRequests.sessionKey, sessionKeys.subscription(subscription.id)),
        eq(agentRequests.kind, "proposal"),
        isNotNull(agentRequests.outcome),
        // Both sides are app-clock times; the decision that last changed the level is left out.
        gt(agentRequests.resolvedAt, subscription.noiseSince),
      ),
    )
    .orderBy(desc(agentRequests.resolvedAt), desc(agentRequests.id))
    .limit(subscriptionNoise.declinedProposals);
  if (
    decided.length < subscriptionNoise.declinedProposals ||
    decided.some((row) => row.outcome?.status !== "declined")
  )
    return;
  const [demoted] = await db
    .update(agentSubscriptions)
    .set({ level: lower, noiseSince: now, updatedAt: now })
    .where(
      and(
        eq(agentSubscriptions.id, subscription.id),
        eq(agentSubscriptions.level, subscription.level),
      ),
    )
    .returning({ id: agentSubscriptions.id });
  if (demoted) hintOwner(db, subscription.ownerUserId);
}
