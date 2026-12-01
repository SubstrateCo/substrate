import {
  demotedSubscriptionLevel,
  parseSessionKey,
  sessionKeys,
  subscriptionLevelAtLeast,
  subscriptionMachine,
  subscriptionNoise,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { inStates } from "../machine-sql";
import { agentRequests } from "../requests/requests.schema";
import { agentSessions } from "../sessions.schema";
import { agentTurns } from "../turns.schema";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, desc, eq, gt, gte, isNotNull, sql } from "drizzle-orm";

function hintOwner(db: DatabaseExecutor, ownerUserId: string) {
  effectsFor(db).hint({ audience: realtimeKeys.user(ownerUserId), domain: "agent-work" });
}

/**
 * Pauses a report+ subscription whose last finished turns all ended silent, counted since its
 * last level change or resume. Called when a turn in the session finishes.
 */
export async function pauseIfQuiet(db: DatabaseExecutor, sessionId: string, now: Date) {
  const [found] = await db
    .select({ subscription: agentSubscriptions })
    .from(agentSessions)
    .innerJoin(
      agentSubscriptions,
      and(
        eq(agentSubscriptions.userAgentId, agentSessions.userAgentId),
        sql`${agentSessions.key} = 'subscription:' || ${agentSubscriptions.id}::text`,
      ),
    )
    .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.kind, "subscription")));
  const subscription = found?.subscription;
  if (subscription?.status !== "active" || !subscriptionLevelAtLeast(subscription.level, "report"))
    return;
  const recent = await db
    .select({ outcome: agentTurns.outcome })
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.sessionId, sessionId),
        eq(agentTurns.status, "completed"),
        gte(agentTurns.finishedAt, subscription.noiseSince),
      ),
    )
    .orderBy(desc(agentTurns.finishedAt), desc(agentTurns.id))
    .limit(subscriptionNoise.quietTurns);
  if (
    recent.length < subscriptionNoise.quietTurns ||
    recent.some((turn) => turn.outcome !== "silent")
  )
    return;
  const [paused] = await db
    .update(agentSubscriptions)
    .set({ status: subscriptionMachine.events.pause.to, pauseReason: "quiet", updatedAt: now })
    .where(
      and(
        eq(agentSubscriptions.id, subscription.id),
        inStates(agentSubscriptions.status, subscriptionMachine.from("pause")),
      ),
    )
    .returning({ id: agentSubscriptions.id });
  if (paused) hintOwner(db, subscription.ownerUserId);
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
