import { inboxItemMachine } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { inStates } from "../../machine-sql";
import { claimableStatuses } from "../../queue/items";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { requeueTurn } from "./recovery";
import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";

/** Withdraw an unstarted batch before dropping its invalid members. Other inputs
 * can be claimed again. Never drop a receipt for work that may have run. */
export async function invalidateUnstarted(db: DatabaseExecutor, affected: SQL, reason: string) {
  const claims = await db
    .selectDistinct({ turn: agentTurns })
    .from(agentTurns)
    .innerJoin(agentWorkItems, eq(agentWorkItems.turnId, agentTurns.id))
    .where(
      and(
        affected,
        eq(agentWorkItems.status, "submitted"),
        eq(agentTurns.status, "assigned"),
        eq(agentTurns.attempt, 1),
        isNull(agentTurns.startedAt),
      ),
    );
  const now = new Date();
  for (const { turn } of claims) await requeueTurn(db, turn, now, now);
  await db
    .update(agentWorkItems)
    .set({ status: inboxItemMachine.events.drop.to, reason })
    .where(
      and(
        affected,
        inArray(agentWorkItems.status, claimableStatuses),
        inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
      ),
    );
}
