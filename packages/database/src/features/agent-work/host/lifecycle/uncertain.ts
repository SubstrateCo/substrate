import { turnMachine } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { inStates } from "../../machine-sql";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step } from "../../workflow";
import type { TurnRow } from "../held-turn";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

function settledEvent(turn: Pick<TurnRow, "interruption">) {
  if (turn.interruption === "stop") return "settleCancelled";
  return turn.interruption ? "settleInterrupted" : "settleCompleted";
}

export const settleUncertainTurnEffect = Effect.fn("AgentWork.settleUncertainTurn")(function* (
  db: DatabaseExecutor,
  turnId: string,
  now: Date,
) {
  const [turn] = yield* step(() => db.select().from(agentTurns).where(eq(agentTurns.id, turnId)));
  if (turn?.status !== "needs_attention" || turn.attentionReason !== "uncertain_input") return;
  const open = yield* step(() =>
    db
      .select({ status: agentWorkItems.status, steered: agentWorkItems.steered })
      .from(agentWorkItems)
      .where(eq(agentWorkItems.turnId, turnId)),
  );
  const waiting = open.some(
    (row) => row.status === "uncertain" || (row.status === "submitted" && !row.steered),
  );
  if (waiting) return;
  const event = settledEvent(turn);
  yield* step(() =>
    db
      .update(agentTurns)
      .set({ status: turnMachine.events[event].to, attentionReason: null, finishedAt: now })
      .where(and(eq(agentTurns.id, turnId), inStates(agentTurns.status, turnMachine.from(event)))),
  );
});
