import type {
  AgentQueueWaitReason,
  AgentQueuedWorkView,
  AgentRequestView,
  AgentWorkSessionView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import { hiddenConversation } from "@substrate/contracts/agent-work";

import { isOpenRequest } from "./requests/requests";
import { type WorkStatus } from "./status";
import { plainReferenceText } from "@/lib/messaging/reference-token";

export type WorkGroup = "Needs you" | "Running" | "Waiting" | "History";
export type WorkEntry =
  | { kind: "turn"; id: string; turn: AgentWorkTurnView; subject: string; group: WorkGroup }
  | { kind: "queue"; id: string; queue: AgentQueuedWorkView; subject: string; group: WorkGroup };

const fallbacks: Record<AgentWorkSessionView["kind"], string> = {
  dm: "Your message",
  thread: "Thread discussion",
  routine: "Scheduled work",
  subscription: "Subscribed record events",
  memory: "Memory review",
  task: "Task assignment",
};

export function workSubject(text: string | null | undefined, session?: AgentWorkSessionView) {
  if (session && !session.placeVisible) return hiddenConversation;
  if (session?.kind === "memory") return fallbacks.memory;
  const preview =
    text &&
    plainReferenceText(text)
      .replace(/^(?:\[Reference\]\s*)+/, "")
      .replace(/\s+/g, " ")
      .trim();
  return preview || (session ? fallbacks[session.kind] : "Agent work");
}

export function turnEntry(
  turn: AgentWorkTurnView,
  subject: string | undefined,
  session: AgentWorkSessionView | undefined,
  requests: readonly AgentRequestView[],
  history = false,
): WorkEntry {
  const attention =
    turn.status === "needs_attention" ||
    requests.some((request) => request.turnId === turn.id && isOpenRequest(request));
  let group: WorkGroup = "Running";
  if (attention) group = "Needs you";
  if (history) group = "History";
  return {
    kind: "turn",
    id: turn.id,
    turn,
    subject: turn.placeVisible ? workSubject(subject, session) : hiddenConversation,
    group,
  };
}

export function queueEntry(queue: AgentQueuedWorkView, session?: AgentWorkSessionView): WorkEntry {
  return {
    kind: "queue",
    id: queue.items[0]!.id,
    queue,
    subject: workSubject(queue.subject, session),
    group:
      queue.waitReason === "uncertain" || queue.waitReason === "needs_attention"
        ? "Needs you"
        : "Waiting",
  };
}

export const queueReasons: Record<AgentQueueWaitReason, string> = {
  budget_held: "Automatic work reached its limit. Review the work before starting a new goal.",
  task_held: "Waiting for the task to be available. Check its blockers, assignment and access.",
  background_paused: "Background activity is paused on this computer. Resume it in agent settings.",
  activity_held: "On request holds this work. Choose Assigned work or Proactive to resume.",
  source_held:
    "Check the source below. Resume it if paused, or review its current instructions and expiry.",
  agent_off: "Enable the agent in Running to resume this work.",
  no_desktop: "No desktop assigned",
  desktop_offline: "Home desktop is offline",
  needs_attention: "Earlier work needs your attention",
  earlier_work: "Waiting for earlier work",
  capacity: "The agent or desktop is at capacity. Work resumes when a slot opens.",
  scheduled: "Waiting for its start time",
  session_closed: "This session is closed",
  pickup: "Waiting for the desktop to pick this up",
  uncertain: "Message delivery is uncertain",
};

export function queueStatus(queue: AgentQueuedWorkView): WorkStatus {
  return {
    tone:
      queue.waitReason === "uncertain" || queue.waitReason === "needs_attention"
        ? "attention"
        : "idle",
    label: queue.waitReason === "uncertain" ? "Delivery uncertain" : "Waiting",
  };
}

export const entryTime = (entry: WorkEntry) =>
  entry.kind === "turn" ? entry.turn.createdAt : entry.queue.items[0]!.createdAt;
