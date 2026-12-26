import type { AgentStatusView } from "../status.ts";
import type { AgentAttentionTurnView, AgentNeedsYou } from "./request-views.ts";

/** The subject of work whose conversation the owner cannot open. It never names the place. */
export const hiddenConversation = "A conversation you can’t open";

/** What the owner decides for a turn that needs attention. */
export function recoverySubject(
  reason: AgentAttentionTurnView["attentionReason"],
  memoryReview = false,
) {
  if (memoryReview || reason === "memory_capacity") return "Memory review paused";
  if (reason === "uncertain_input") return "Decide whether to resend a message";
  if (reason === "unfinished_tool") return "Review an interrupted change";
  if (reason === "resume_failed") return "Recover a session that could not resume";
  if (reason === "failed") return "Review failed work";
  return "Review stopped work";
}

/** What the owner decides for an uncertain item, and for an agent that needs them. */
export const uncertainItemSubject = "Decide whether to resend a message";
export const stoppedAgentSubject = "Review this agent’s stopped work";

/**
 * Match the Needs you list without counting an agent or uncertain item twice. Agents come from the
 * agent status list: those whose status is needs_you and that no listed work explains.
 */
export function needsYouItems(
  data: AgentNeedsYou | undefined,
  statuses: readonly AgentStatusView[] | undefined,
) {
  const requests = data?.requests ?? [];
  const collaborations = data?.collaborations ?? [];
  const uncertainByTurn = new Map<string, string[]>(
    (data?.turns ?? []).map((turn) => [turn.id, []]),
  );
  const items = (data?.items ?? []).filter((item) => {
    const turnId = item.turnId;
    const uncertain = turnId === null ? undefined : uncertainByTurn.get(turnId);
    uncertain?.push(item.id);
    return !turnId || !uncertain;
  });
  const turns = (data?.turns ?? []).map((turn) => ({
    ...turn,
    uncertainItemIds: [...(uncertainByTurn.get(turn.id) ?? [])],
  }));
  const explained = new Set([
    ...requests.map((request) => request.userAgentId),
    ...turns.map((turn) => turn.userAgentId),
    ...items.map((item) => item.userAgentId),
    ...collaborations.map((chain) => chain.userAgentId),
  ]);
  const agents = (statuses ?? []).filter(
    (status) => status.state === "needs_you" && !explained.has(status.userAgentId),
  );
  return { requests, turns, items, agents, collaborations };
}

export function needsYouCount(
  data: AgentNeedsYou | undefined,
  statuses: readonly AgentStatusView[] | undefined,
) {
  const { requests, turns, items, agents, collaborations } = needsYouItems(data, statuses);
  return requests.length + turns.length + items.length + agents.length + collaborations.length;
}
