import type { AgentRequestView, AgentVisibleRequestView } from "@substrate/contracts/agent-work";

import type { agentRequests } from "./requests/requests.schema";

const iso = (value: Date | null) => value?.toISOString() ?? null;

type Agent = { actorId: string; name: string };

export function toRequestView(row: {
  request: typeof agentRequests.$inferSelect;
  agent: Agent;
  conversationName: string | null;
  targetVisible: boolean;
}): AgentRequestView {
  const { request, agent, conversationName: name, targetVisible } = row;
  const common = {
    id: request.id,
    userAgentId: request.userAgentId,
    agent,
    turnId: request.turnId,
    kind: request.kind,
    mode: request.mode,
    status: request.status,
    createdAt: request.createdAt.toISOString(),
    resolvedAt: iso(request.resolvedAt),
    expiresAt: iso(request.expiresAt),
  };
  if (requestHidden(request, name)) return { ...common, place: { access: "hidden" } };
  return {
    ...common,
    sessionKey: request.sessionKey,
    ...requestDetails(request, name, targetVisible),
  };
}

/**
 * Whether the owner sees only a placeholder: they cannot open the request's conversation now
 * (`name` null). Shared by agents' and external assistants' requests.
 */
export const requestHidden = (request: { conversationId: string | null }, name: string | null) =>
  request.conversationId !== null && name === null;

/**
 * What the owner sees of a request that is not hidden: its place, its payload and answer, and its
 * proposal while every conversation it names is visible (`targetVisible`).
 */
export function requestDetails(
  request: Pick<
    typeof agentRequests.$inferSelect,
    | "conversationId"
    | "threadId"
    | "anchorMessageId"
    | "payload"
    | "response"
    | "proposedAction"
    | "actionHash"
    | "outcome"
  >,
  name: string | null,
  targetVisible: boolean,
) {
  let place: AgentVisibleRequestView["place"] = { access: "none" };
  if (request.conversationId && name !== null)
    place = {
      access: "visible",
      conversationId: request.conversationId,
      threadId: request.threadId,
      conversationName: name,
      anchorMessageId: request.anchorMessageId,
    };
  return {
    place,
    payload: request.payload,
    response: request.response,
    proposal:
      request.proposedAction && request.actionHash && targetVisible
        ? {
            action: request.proposedAction,
            actionHash: request.actionHash,
            outcome: request.outcome,
          }
        : null,
  };
}
