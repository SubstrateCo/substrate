import type {
  AgentAttentionTurnView,
  AgentNeedsYou,
  AgentRequestView,
  AgentStatusView,
  AgentUncertainItemView,
} from "@substrate/contracts/agent-work";
import { needsYouItems } from "@substrate/contracts/agent-work/needs-you";

import { hiddenConversation } from "../hidden-records";
import { workSubject } from "../work-console";

export type AttentionGroup = "Questions" | "Approvals" | "Recovery";
type EntryBase = { id: string; subject: string; group: AttentionGroup; createdAt: string };
export type AttentionEntry = EntryBase &
  (
    | { kind: "request"; request: AgentRequestView }
    | { kind: "turn"; turn: AgentAttentionTurnView; uncertainItemIds: string[] }
    | { kind: "item"; item: AgentUncertainItemView }
    | { kind: "agent"; status: AgentStatusView }
  );

function requestSubject(request: AgentRequestView) {
  const payload = request.payload;
  if (!payload) return hiddenConversation;
  if (payload.type === "proposal") return workSubject(payload.summary);
  if (payload.type === "questions" && payload.questions.length === 1)
    return workSubject(payload.questions[0]!.question);
  return workSubject(payload.title);
}

function recoverySubject(reason: AgentAttentionTurnView["attentionReason"]) {
  if (reason === "uncertain_input") return "Decide whether to resend a message";
  if (reason === "unfinished_tool") return "Review an interrupted change";
  if (reason === "resume_failed") return "Recover a session that could not resume";
  if (reason === "failed") return "Review failed work";
  return "Review stopped work";
}

export function attentionEntries(data: AgentNeedsYou | undefined): AttentionEntry[] {
  const { requests, turns, items, agents } = needsYouItems(data);
  const entries: AttentionEntry[] = [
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
      subject: recoverySubject(turn.attentionReason),
      group: "Recovery",
      createdAt: turn.finishedAt ?? turn.createdAt,
      turn,
      uncertainItemIds: turn.uncertainItemIds,
    })),
    ...items.map((item): AttentionEntry => ({
      id: `item:${item.id}`,
      kind: "item",
      subject: "Decide whether to resend a message",
      group: "Recovery",
      createdAt: item.createdAt,
      item,
    })),
    ...agents.map((status): AttentionEntry => ({
      id: `agent:${status.userAgentId}`,
      kind: "agent",
      subject: "Review this agent’s stopped work",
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
  if (entry.kind === "request") return { id: entry.request.userAgentId, ...entry.request.agent };
  if (entry.kind === "turn") return { id: entry.turn.userAgentId, ...entry.turn.agent };
  if (entry.kind === "item") return { id: entry.item.userAgentId, ...entry.item.agent };
  return { id: entry.status.userAgentId, ...entry.status.agent };
}
