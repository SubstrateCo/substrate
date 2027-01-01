import type { AgentStatusView } from "@substrate/contracts/agent-work";

import { agentStatusFor } from "./status-lookup";
import { status } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

function countedSnapshot(rows: AgentStatusView[]) {
  let visits = 0;
  const snapshot = rows.slice();
  rows.forEach((row, index) => {
    Object.defineProperty(snapshot, index, {
      get() {
        visits++;
        return row;
      },
    });
  });
  return { snapshot: Object.freeze(snapshot), visits: () => visits };
}

test("Agents and Messages sidebar lookups share one scan per status snapshot", () => {
  const rows = Array.from({ length: 100 }, (_, index) =>
    status({ userAgentId: `agent-${index}` }),
  );
  const counted = countedSnapshot(rows);
  // Both sidebars resolve each row, then repeat against the same query snapshot.
  for (let render = 0; render < 2; render++) {
    for (const row of rows) {
      const agentsStatus = agentStatusFor(counted.snapshot, row.userAgentId);
      const messagesStatus = agentStatusFor(counted.snapshot, row.userAgentId);
      expect(agentsStatus).toBe(row);
      expect(messagesStatus).toBe(row);
    }
  }
  expect(agentStatusFor(counted.snapshot, "missing")).toBeUndefined();
  expect(counted.visits()).toBe(rows.length);
});

test("replacement and removal stay snapshot-local when old and new consumers interleave", () => {
  const old = status({ userAgentId: "agent", state: "working" });
  const removed = status({ userAgentId: "removed" });
  const previous = Object.freeze([old, removed]);
  expect(agentStatusFor(previous, "agent")).toBe(old);

  const updated = status({ userAgentId: "agent", state: "idle" });
  const duplicate = status({ userAgentId: "agent", state: "needs_you" });
  const current = Object.freeze([updated, duplicate]);
  expect(agentStatusFor(current, "agent")).toBe(updated);
  expect(agentStatusFor(current, "removed")).toBeUndefined();
  expect(agentStatusFor(previous, "agent")).toBe(old);
  expect(agentStatusFor(current, "agent")).toBe(updated);
  expect(agentStatusFor(Object.freeze([]), "agent")).toBeUndefined();
  expect(agentStatusFor(undefined, "agent")).toBeUndefined();
});
