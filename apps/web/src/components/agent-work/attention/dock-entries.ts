import type {
  AgentHeldReplyView,
  AgentNeedsYou,
  AgentRoutineApprovalView,
} from "@substrate/contracts/agent-work";

import {
  attentionAgent,
  attentionEntries,
  type AttentionEntry,
} from "@/lib/agent-work/attention/inbox";

export type DockEntry =
  | AttentionEntry
  | {
      kind: "routine";
      id: string;
      subject: string;
      createdAt: string;
      approval: AgentRoutineApprovalView;
    }
  | { kind: "limit"; id: string; subject: string; createdAt: string; held: AgentHeldReplyView };

export function dockEntries(data: AgentNeedsYou | undefined): DockEntry[] {
  return [
    ...attentionEntries(data, []),
    ...(data?.routines ?? []).map((approval): DockEntry => ({
      kind: "routine",
      id: `routine:${approval.routine.id}`,
      subject: approval.routine.name,
      createdAt: approval.updatedAt,
      approval,
    })),
    ...(data?.limits ?? []).map((held): DockEntry => ({
      kind: "limit",
      id: `limit:${held.id}`,
      subject: "Review an execution limit",
      createdAt: held.createdAt,
      held,
    })),
  ].toSorted(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function dockAgent(entry: DockEntry) {
  if (entry.kind === "routine")
    return { id: entry.approval.routine.userAgentId, ...entry.approval.agent };
  if (entry.kind === "limit") return { id: entry.held.userAgentId, ...entry.held.agent };
  return attentionAgent(entry);
}
