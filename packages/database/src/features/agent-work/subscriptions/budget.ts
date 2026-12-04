import { subscriptionTiming } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { agentSessions } from "../queue/sessions.schema";
import { agentTurns } from "../turns/turns.schema";
import { and, count, eq, gt } from "drizzle-orm";

/** Claimed subscription turns consume budget, including turns not yet started by the host. */
export async function subscriptionTurnsClaimed(
  db: DatabaseExecutor,
  userAgentId: string,
  now: Date,
) {
  const [row] = await db
    .select({ count: count() })
    .from(agentTurns)
    .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .where(
      and(
        eq(agentTurns.userAgentId, userAgentId),
        gt(agentTurns.createdAt, new Date(now.getTime() - subscriptionTiming.budgetWindowMs)),
        eq(agentSessions.kind, "subscription"),
      ),
    );
  return row?.count ?? 0;
}
