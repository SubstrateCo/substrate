import {
  parseSessionKey,
  type AgentSessionKind,
  type SubscriptionLevel,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, eq } from "drizzle-orm";

/**
 * The level a turn runs at: null outside subscription sessions. A subscription that was paused or
 * deleted while its turn runs gives observe.
 */
export async function subscriptionTurnLevel(
  db: DatabaseExecutor,
  turn: { sessionKind: AgentSessionKind; sessionKey: string; userAgentId: string },
): Promise<SubscriptionLevel | null> {
  if (turn.sessionKind !== "subscription") return null;
  const key = parseSessionKey(turn.sessionKey);
  if (key?.kind !== "subscription") return "observe";
  const [row] = await db
    .select({ level: agentSubscriptions.level, status: agentSubscriptions.status })
    .from(agentSubscriptions)
    .where(
      and(eq(agentSubscriptions.id, key.id), eq(agentSubscriptions.userAgentId, turn.userAgentId)),
    );
  return row?.status === "active" ? row.level : "observe";
}
