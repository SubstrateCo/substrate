import type { AgentStatusView } from "../status.ts";
import type { AgentAttentionTurnView, AgentNeedsYou } from "./request-views.ts";

/** The subject of work whose conversation the owner cannot open. It never names the place. */
export const hiddenConversation = "A conversation you can’t open";

/** What the owner decides for a turn that needs attention. */
export function recoverySubject(reason: AgentAttentionTurnView["attentionReason"]) {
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
  // An assistant has no status list: its requests are listed on their own.
  const assistantRequests = data?.assistantRequests ?? [];
  const turns = (data?.turns ?? []).map((turn) => ({
    ...turn,
    uncertainItemIds: (data?.items ?? [])
      .filter((item) => item.turnId === turn.id)
      .map((item) => item.id),
  }));
  const listedTurns = new Set(turns.map((turn) => turn.id));
  const items = (data?.items ?? []).filter((item) => !item.turnId || !listedTurns.has(item.turnId));
  const explained = new Set([
    ...requests.map((request) => request.userAgentId),
    ...turns.map((turn) => turn.userAgentId),
    ...items.map((item) => item.userAgentId),
  ]);
  const agents = (statuses ?? []).filter(
    (status) => status.state === "needs_you" && !explained.has(status.userAgentId),
  );
  return { requests, assistantRequests, turns, items, agents };
}

export function needsYouCount(
  data: AgentNeedsYou | undefined,
  statuses: readonly AgentStatusView[] | undefined,
) {
  const { requests, assistantRequests, turns, items, agents } = needsYouItems(data, statuses);
  return requests.length + assistantRequests.length + turns.length + items.length + agents.length;
}
