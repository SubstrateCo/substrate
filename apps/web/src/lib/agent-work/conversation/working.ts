import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";

/** Working indicators are not an inbox: decisions, queued and finished work stay elsewhere. */
export function isWorkingTurn(
  turn: Pick<AgentWorkTurnView, "status">,
  request?: Pick<AgentRequestView, "kind">,
) {
  return (
    !request &&
    (turn.status === "assigned" || turn.status === "running" || turn.status === "stopping")
  );
}
