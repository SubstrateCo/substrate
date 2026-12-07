import type { AgentNeedsYou, AgentStatusView } from "@substrate/contracts/agent-work";
import {
  needsYouAgentsShown,
  type StatusRead,
} from "@substrate/contracts/agent-work/presentation/attention/needs-you-agents";

import { useState } from "react";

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
