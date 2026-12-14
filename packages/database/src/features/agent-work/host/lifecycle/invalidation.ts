import { inboxItemMachine } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { inStates } from "../../machine-sql";
import { claimableStatuses } from "../../queue/items";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow } from "../../workflow";
import { requeueTurnEffect } from "./recovery";
import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { Effect, DateTime } from "effect";

/** Withdraw an unstarted batch before dropping its invalid members. Other inputs
 * can be claimed again. Never drop a receipt for work that may have run. */
const invalidateUnstartedEffect = Effect.fn("AgentWork.invalidateUnstarted")(function* (
  db: DatabaseExecutor,
  affected: SQL,
  reason: string,
) {
  const claims = yield* step(() =>
    db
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
      ),
  );
  const now = DateTime.toDateUtc(yield* DateTime.now);
  for (const { turn } of claims) yield* requeueTurnEffect(db, turn, now, now);
  yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events.drop.to, reason })
      .where(
        and(
          affected,
          inArray(agentWorkItems.status, claimableStatuses),
          inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
        ),
      ),
  );
});

export function invalidateUnstarted(...args: Parameters<typeof invalidateUnstartedEffect>) {
  return runWorkflow(invalidateUnstartedEffect(...args));
}
