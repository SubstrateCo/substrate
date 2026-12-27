import type { RunRecord } from "../runner.ts";

/** Compare identity sets without allowing duplicate or extra targets. */
export function exactIds(actual: readonly string[] | undefined, expected: readonly string[]) {
  return (
    !!actual &&
    actual.length === expected.length &&
    new Set(actual).size === actual.length &&
    expected.every((id) => actual.includes(id))
  );
}

/** Include pending and failed attempts so splitting or retrying cannot hide extra batches. */
export const batchAttempts = (record: RunRecord, tool: string) =>
  record.turns.flatMap((turn) => turn.calls).filter((call) => call.tool === tool);
