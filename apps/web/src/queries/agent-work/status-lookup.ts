import type { AgentStatusView } from "@substrate/contracts/agent-work";

import { firstById } from "@/lib/agent-work/first-by-id";

const bySnapshot = new WeakMap<readonly AgentStatusView[], ReadonlyMap<string, AgentStatusView>>();

/** Status reads replace immutable query snapshots; each snapshot owns its first-match index. */
export function agentStatusFor(
  rows: readonly AgentStatusView[] | undefined,
  agentId: string,
): AgentStatusView | undefined {
  if (!rows) return undefined;
  let index = bySnapshot.get(rows);
  if (!index) {
    index = firstById(rows, (row) => row.userAgentId);
    bySnapshot.set(rows, index);
  }
  return index.get(agentId);
}
