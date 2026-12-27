import type { RunRecord } from "../runner.ts";

/** Only a completed native invocation of the fixture counts, never labels or stdout. */
export function observedExecution(record: RunRecord): boolean {
  return record.turns.some(
    (turn) => turn.status === "completed" && turn.executionObserved === true,
  );
}
