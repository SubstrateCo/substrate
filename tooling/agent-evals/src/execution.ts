import type { ExecutionMatch } from "@substrate/harness-runtime";

import type { RunRecord } from "./runner.ts";

/** Keep only matched lifecycle state in memory and one boolean in the saved turn. */
export function executionEvidence() {
  const active = new Map<
    string,
    { generation: number; record: RunRecord["turns"][number]; items: Map<string, boolean> }
  >();
  return {
    begin(turn: { id: string; generation: number }, record: RunRecord["turns"][number]) {
      record.executionObserved = false;
      active.set(turn.id, {
        generation: turn.generation,
        record,
        items: new Map<string, boolean>(),
      });
    },
    observe(this: void, match: ExecutionMatch & { turnId: string; generation: number }) {
      const turn = active.get(match.turnId);
      if (!turn || turn.generation !== match.generation) return;
      if (!match.matched && !turn.items.has(match.itemId)) return;
      turn.items.set(match.itemId, match.matched && match.status === "completed");
      turn.record.executionObserved = [...turn.items.values()].some(Boolean);
    },
    end(turnId: string) {
      active.delete(turnId);
    },
  };
}
