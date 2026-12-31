import type { TurnPlace } from "../../agent-tools/turn-context.ts";
import type { AgentAvatarCode } from "../../agents/avatar.ts";
import type { QuotaFailure } from "../../harness-runtime/quota.ts";
import type { TurnKind, Usage } from "../../harness-runtime/runtime.ts";
import type { AgentRequestView } from "../requests/request-views.ts";
import type {
  AgentSessionResetReason,
  AgentSessionStatus,
  InboxLane,
  InboxSource,
  InboxSourceRef,
  InboxStatus,
  TurnAttentionReason,
  TurnInterruption,
  TurnOutcome,
  TurnOutputView,
  TurnProgressState,
  TurnSourceMessage,
  TurnStatus,
} from "./turns.ts";
import type { AgentSessionKey, AgentSessionKind } from "./wakes.ts";

export interface AgentWorkSessionView {
  id: string;
  userAgentId: string;
  /** Null when the place is hidden: the key names the conversation or thread. */
  key: AgentSessionKey | null;
  kind: AgentSessionKind;
  origin: TurnPlace | null;
  destination: TurnPlace | null;
  status: AgentSessionStatus;
  /** Grows each time the owner starts the session fresh or starts a new topic. */
  resetGeneration: number;
  resetReason: AgentSessionResetReason | null;
  placeVisible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentWorkTurnView {
  id: string;
  sessionId: string;
  userAgentId: string;
  sessionKind: AgentSessionKind;
  /** Supports direct links to older turns outside the loaded activity page. */
  sessionKey?: AgentSessionKey;
  kind: TurnKind;
  status: TurnStatus;
  outcome: TurnOutcome | null;
  attempt: number;
  generation: number;
  /** The epoch handoff turn of its session. */
  handoff: boolean;
  itemIds: string[];
  /** Reasons for admitted work, including later input; empty when its place is hidden. */
  wakeReasons: string[];
  inferredReply?: boolean;
  /** The leased desktop, when still recorded. Never inferred from the current home. */
  deviceName?: string;
  subscriptionIds?: string[];
  /** Readable subscription matches, oldest first by message time. */
  matchedMessages?: Pick<TurnSourceMessage, "messageId" | "conversationId">[];
  /** What the turn published: messages, requests and tasks the owner can still see. */
  outputs: TurnOutputView[];
  sourceMessages: TurnSourceMessage[];
  /** Placement for answer and approval turns: the anchors of the requests they answer. */
  requestAnchors: { requestId: string; anchorMessageId: string | null }[];
  /** Placement for recovery turns: the turn this one resumes. */
  resumesTurnId: string | null;
  activity: string | null;
  error: string | null;
  quotaFailure?: QuotaFailure | null;
  attentionReason: TurnAttentionReason | null;
  interruption: TurnInterruption | null;
  usage: Usage | null;
  placeVisible: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface AgentWorkItemView {
  id: string;
  sessionId: string;
  turnId: string | null;
  source: InboxSource;
  /** Null when the place is hidden. */
  sourceRef: InboxSourceRef | null;
  lane: InboxLane;
  status: InboxStatus;
  /** An owner item waiting for a busy slot. The owner can send it now. */
  held: boolean;
  /** Sent into a live turn with steer. */
  steered: boolean;
  /** Why an item was dropped, such as source_inaccessible. */
  reason: string | null;
  availableAt: string;
  createdAt: string;
}

export type AgentQueueWaitReason =
  | "background_paused"
  | "source_held"
  | "task_held"
  | "budget_held"
  | "agent_off"
  | "no_desktop"
  | "desktop_offline"
  | "needs_attention"
  | "earlier_work"
  | "capacity"
  | "scheduled"
  | "session_closed"
  | "pickup"
  | "uncertain";

export interface AgentQueuedWorkView {
  sessionId: string;
  subject: string | null;
  items: AgentWorkItemView[];
  wakeReasons?: string[];
  matchedMessages?: Pick<TurnSourceMessage, "messageId" | "conversationId">[];
  waitReason: AgentQueueWaitReason;
  blockingTurnId: string | null;
}

/** GET /agent-work/agents/:id/activity: current work and a page of history. */
export interface AgentActivityView {
  /** Owner-readable live turns and queued inputs across workspaces, first page only. */
  deviceCounts?: { deviceId: string; running: number; waiting: number };
  /** Current work is independent of history pagination. Only the first page carries it. */
  sessions: AgentWorkSessionView[];
  currentTurns: AgentWorkTurnView[];
  queue: AgentQueuedWorkView[];
  /** Accessible source excerpts and routine subjects, keyed by work or message ID. */
  subjects: Record<string, string>;
  turns: AgentWorkTurnView[];
  nextCursor: string | null;
  /**
   * In how many milliseconds, from the response, current work changes by time alone: scheduled
   * queued work becomes due. Null when only a change sends a hint.
   */
  refreshInMs: number | null;
}

/**
 * An agent that works in a conversation now, as its readers see it. Every member who can open the
 * conversation reads it, across organizations. It names no turn, session, request, queue item,
 * activity, error or transcript: those stay owner-only.
 */
export interface AgentPresenceView {
  agent: { actorId: string; name: string; avatar: AgentAvatarCode };
  /** The newest message of this conversation that the work answers, or null when it has none. */
  anchorMessageId: string | null;
  /** The thread of the work in this conversation, or null at the top level. */
  threadId: string | null;
  status: TurnProgressState | "queued";
  /** Batching ends at this time, not a promised start. Other queue waits need not expose a time. */
  availableAt?: string;
}

export interface AgentExecutionLimit {
  name: string;
  anchorMessageId: string;
  /** Only the agent owner in this workspace may inspect or release this request. */
  owner?: { itemId: string; reason: "starts" | "tools" | "minutes"; limit: number };
}

/** GET /agent-work/conversations/:id/work: the owner's agent work in one conversation. */
export interface AgentConversationWorkView {
  executionLimits?: AgentExecutionLimit[];
  conversationId: string;
  /** Sessions that come from or post to this conversation. */
  sessions: AgentWorkSessionView[];
  /** Their latest turns, newest first. */
  turns: AgentWorkTurnView[];
  /** Items not yet in a finished turn: pending, held, submitted and uncertain. */
  items: AgentWorkItemView[];
  /** The owner's requests that come from or post to this conversation. */
  requests: AgentRequestView[];
  /**
   * Agents that work here now and are not in the reader's owner work above: other people's, and
   * the reader's own agents of another workspace. Pending conversation subscriptions also
   * appear for their owner. Every reader gets only read-only presence, never queue details.
   */
  presence: AgentPresenceView[];
}

/** POST /agent-work/turns/:id/stop|retry|dismiss|start-fresh: the turn after the command. */
export interface AgentTurnCommandResult {
  turn: AgentWorkTurnView;
}

/** POST /agent-work/items/:id/send-now|resend|discard: the item after the command. */
export interface AgentItemCommandResult {
  item: AgentWorkItemView;
  /** Send now: the live turn it interrupts, so that the item runs next. */
  interruptedTurnId: string | null;
}

/** POST /agent-work/conversations/:id/new-topic: the DM sessions that start fresh. */
export interface AgentNewTopicResult {
  sessionIds: string[];
}
