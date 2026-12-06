import type { AgentNeedsYou, AgentStatusView } from "@substrate/contracts/agent-work";
import { needsYouItems } from "@substrate/contracts/agent-work/needs-you";

import { useState } from "react";

type StatusRead = { data: readonly AgentStatusView[] | undefined; isFetching: boolean };

/**
 * The agent entries to show now, and the entries to hold for the next render. While the status
 * list is fetching, the entries of the last time it settled stay; otherwise the current ones show.
 */
export function needsYouAgentsShown(
  held: readonly AgentStatusView[],
  needsYou: AgentNeedsYou | undefined,
  status: StatusRead,
) {
  const current = needsYouItems(needsYou, status.data).agents;
  if (status.isFetching) return { shown: held, held };
  return { shown: current, held: sameAgents(held, current) ? held : current };
}

/**
 * The agents the Needs you list shows, from the status list (`agentStatusOptions`). The status and
 * Needs you reads settle at different times after one change, so while the status list is
 * fetching this keeps the agent entries of the last time it settled: an agent does not show both a
 * request and a "stopped work" entry because one read was newer. Pass the result as `statuses` to
 * `needsYouItems`, which drops agents that listed work now explains.
 */
export function useNeedsYouAgents(
  needsYou: AgentNeedsYou | undefined,
  status: StatusRead,
): readonly AgentStatusView[] {
  const [held, setHeld] = useState<readonly AgentStatusView[]>([]);
  const next = needsYouAgentsShown(held, needsYou, status);
  if (next.held !== held) setHeld(next.held);
  return next.shown;
}

function sameAgents(a: readonly AgentStatusView[], b: readonly AgentStatusView[]) {
  return a.length === b.length && a.every((status, index) => status === b[index]);
}
