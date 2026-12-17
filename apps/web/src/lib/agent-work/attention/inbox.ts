import type {
  AgentAttentionTurnView,
  AgentCollaborationCheckpoint,
  AgentNeedsYou,
  AgentRequestView,
  AgentStatusView,
  AgentUncertainItemView,
} from "@substrate/contracts/agent-work";
import {
  hiddenConversation,
  needsYouItems,
  recoverySubject,
  stoppedAgentSubject,
  uncertainItemSubject,
} from "@substrate/contracts/agent-work";

import { workSubject } from "../work-console";

export type AttentionGroup = "Questions" | "Approvals" | "Recovery";
type EntryBase = { id: string; subject: string; group: AttentionGroup; createdAt: string };
export type AttentionEntry = EntryBase &
  (
    | { kind: "request"; request: AgentRequestView }
    | { kind: "turn"; turn: AgentAttentionTurnView; uncertainItemIds: string[] }
    | { kind: "item"; item: AgentUncertainItemView }
    | { kind: "agent"; status: AgentStatusView }
    | { kind: "collaboration"; collaboration: AgentCollaborationCheckpoint }
  );

function requestSubject(request: AgentRequestView) {
  const payload = request.payload;
  if (!payload) return hiddenConversation;
  if (payload.type === "proposal") return workSubject(payload.summary);
  if (payload.type === "questions" && payload.questions.length === 1)
    return workSubject(payload.questions[0]!.question);
  return workSubject(payload.title);
}

/** `statuses`: the agent status list, or the held agents of `useNeedsYouAgents`. */
export function attentionEntries(
  data: AgentNeedsYou | undefined,
  statuses: readonly AgentStatusView[] | undefined,
): AttentionEntry[] {
  const { requests, turns, items, agents, collaborations } = needsYouItems(data, statuses);
  const entries: AttentionEntry[] = [
    ...collaborations.map((collaboration): AttentionEntry => ({
      id: `collaboration:${collaboration.id}`,
      kind: "collaboration",
      subject: "Review paused agent collaboration",
      group: "Recovery",
      createdAt: collaboration.createdAt,
      collaboration,
    })),
    ...requests.map((request): AttentionEntry => ({
      id: `request:${request.id}`,
      kind: "request",
      subject: requestSubject(request),
      group:
        request.payload?.type === "questions" || request.kind === "question"
          ? "Questions"
          : "Approvals",
      createdAt: request.createdAt,
      request,
    })),
    ...turns.map((turn): AttentionEntry => ({
      id: `turn:${turn.id}`,
      kind: "turn",
      subject: turn.quotaFailure
        ? "Review a usage limit"
        : recoverySubject(turn.attentionReason, turn.memoryReview),
      group: "Recovery",
      createdAt: turn.finishedAt ?? turn.createdAt,
      turn,
      uncertainItemIds: turn.uncertainItemIds,
    })),
    ...items.map((item): AttentionEntry => ({
      id: `item:${item.id}`,
      kind: "item",
      subject: uncertainItemSubject,
      group: "Recovery",
      createdAt: item.createdAt,
      item,
    })),
    ...agents.map((status): AttentionEntry => ({
      id: `agent:${status.userAgentId}`,
      kind: "agent",
      subject: stoppedAgentSubject,
      group: "Recovery",
      createdAt: status.updatedAt,
      status,
    })),
  ];
  return entries.sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function attentionAgent(entry: AttentionEntry) {
  if (entry.kind === "collaboration")
    return { id: entry.collaboration.userAgentId, ...entry.collaboration.agent };
  if (entry.kind === "request") return { id: entry.request.userAgentId, ...entry.request.agent };
  if (entry.kind === "turn") return { id: entry.turn.userAgentId, ...entry.turn.agent };
  if (entry.kind === "item") return { id: entry.item.userAgentId, ...entry.item.agent };
  return { id: entry.status.userAgentId, ...entry.status.agent };
}
