import type { AgentNeedsYou, AgentStatusView } from "../../index";
import { needsYouItems } from "../../requests/needs-you";

export type StatusRead = { data: readonly AgentStatusView[] | undefined; isFetching: boolean };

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

function sameAgents(a: readonly AgentStatusView[], b: readonly AgentStatusView[]) {
  return a.length === b.length && a.every((status, index) => status === b[index]);
}
