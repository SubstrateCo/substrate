import type { HarnessKind } from "../../harness-runtime/kinds.ts";
import type {
  HarnessEventBody,
  HarnessPlan,
  ToolProgress,
  Usage,
} from "../../harness-runtime/runtime.ts";
import type { EntityType } from "../../records/registry.ts";
import type { HostItem } from "../control/items.ts";
import type { turnSourceMessageSchema } from "../control/turns.ts";
import type { AgentRequestKind } from "../requests/requests.ts";
import type { z } from "zod";

export const agentSessionStatuses = ["idle", "working", "closed"] as const;
export type AgentSessionStatus = (typeof agentSessionStatuses)[number];

/**
 * Why the owner reset a session's context. The host opens a fresh native session before the
 * session's next turn when its reset generation grew.
 */
export const agentSessionResetReasons = ["new_topic", "start_fresh"] as const;
export type AgentSessionResetReason = (typeof agentSessionResetReasons)[number];

export const inboxSources = [
  "owner_message",
  "agent_message",
  "answer",
  "approval_result",
  "routine",
  "recovery",
  "epoch",
  "reflect",
  /** A batch of thread messages for one existing turn. Never starts a turn. */
  "thread_context",
  /** The owner made the agent responsible for a record, such as by assigning it a task. */
  "record_event",
  /** A wake the agent set for itself. It becomes available at its wake time. */
  "self_wake",
  /** Record events that matched one of the agent's subscriptions. The body is built on delivery. */
  "subscription_event",
  /** A request to set up or review the agent's subscriptions. The body is server-owned text. */
  "subscription_review",
] as const;
export type InboxSource = (typeof inboxSources)[number];

/** Pending wakes per agent. */
export const maxPendingWakes = 10;
export const wakeMinDelayMs = 60_000;
export const wakeMaxDelayMs = 30 * 24 * 60 * 60_000;

/** Claim order. Background items move up one lane for every inboxLaneAgingMs they wait. */
export const inboxLanes = ["owner", "system", "background"] as const;
export const inboxLaneAgingMs = 10 * 60_000;
export type InboxLane = (typeof inboxLanes)[number];

export const inboxStatuses = [
  "pending",
  "submitted",
  "consumed",
  "confirmed_unconsumed",
  "uncertain",
  "dropped",
  "superseded",
  "expired",
] as const;
export type InboxStatus = (typeof inboxStatuses)[number];

export type InboxSourceRef = HostItem["sourceRef"];
export type RequestInboxSource = Extract<InboxSourceRef, { requestId: string }>["source"];

export const turnStatuses = [
  "assigned",
  "running",
  "waiting",
  "stopping",
  "completed",
  "cancelled",
  "interrupted",
  "needs_attention",
  "failed",
] as const;
export type TurnStatus = (typeof turnStatuses)[number];
export const turnProgressStates = ["running", "waiting"] as const satisfies readonly TurnStatus[];
export type TurnProgressState = (typeof turnProgressStates)[number];
export const liveTurnStatuses: readonly TurnStatus[] = [
  "assigned",
  "running",
  "waiting",
  "stopping",
];

/**
 * Who ended a live turn early. owner: Send now interrupted it. stop: the owner stopped it. app:
 * the host closed while it ran. budget: it ran too long. retire: the host switched organization
 * or account. moved: the agent moved to another device.
 */
export const turnInterruptions = ["owner", "stop", "app", "budget", "retire", "moved"] as const;
export type TurnInterruption = (typeof turnInterruptions)[number];

export const turnOutcomes = ["replied", "silent", "asked", "proposed"] as const;
export type TurnOutcome = (typeof turnOutcomes)[number];

export const turnAttentionReasons = [
  "unfinished_tool",
  "uncertain_input",
  "resume_failed",
  "interrupted_again",
  "memory_capacity",
  "failed",
  "refused",
] as const;
export type TurnAttentionReason = (typeof turnAttentionReasons)[number];

export type TurnOutputView =
  | {
      kind: "message";
      id: string;
      conversationId: string;
      threadId: string | null;
      createdAt: string;
    }
  /** A record the turn created. */
  | { kind: "record"; entityType: EntityType; id: string; createdAt: string }
  | { kind: "request"; id: string; createdAt: string };

/** A source message of the turn that the owner could see when the turn was claimed. */
export type TurnSourceMessage = z.infer<typeof turnSourceMessageSchema>;

/** Data for each turn event kind. */
export interface TurnEventData {
  turn_started: Record<string, never>;
  text: { text: string };
  activity: { text: string };
  /** hostTool: the call is one Substrate tool call, which the server can replay. */
  tool_started: { itemType: string; title: string; hostTool?: boolean };
  tool_completed: { status: Extract<HarnessEventBody, { type: "item.completed" }>["status"] };
  tool_updated: {
    title: string;
    itemType: string;
    status?: ToolProgress;
    summary?: string | null;
  };
  plan: { plan: HarnessPlan };
  request: { requestId: string; kind: AgentRequestKind };
  request_resolved: { requestId: string };
  input_submitted: { inputId: string; text?: string };
  input_consumed: { inputId: string };
  /** body: a published message's text, as the agent sent it. Older events lack it. */
  output: TurnOutputView & { body?: string };
  /** Written by older hosts only: the attempt's last usage is now in turn_finished. */
  usage: { usage: Usage };
  note: { text: string };
  error: { code: string; message: string };
  turn_finished: {
    status: TurnStatus;
    outcome: TurnOutcome | null;
    usage?: Usage;
    /** Local only: the harness that executed this attempt, fixed when its session opened. */
    harness?: HarnessKind;
    /** Local only: minimum free space for the failed batch in each affected scope. */
    memoryRequired?: { key: string; free: number }[];
  };
}
export type TurnEventKind = keyof TurnEventData;

export type TurnEventView = {
  [K in TurnEventKind]: {
    turnId: string;
    seq: number;
    attempt: number;
    kind: K;
    /** The native tool or message item, for tool events. */
    itemId: string | null;
    data: TurnEventData[K];
    createdAt: string;
  };
}[TurnEventKind];
