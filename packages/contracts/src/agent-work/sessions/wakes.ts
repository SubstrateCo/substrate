import { attachmentRef } from "../../files/attachments.ts";
import { agentRequestResponse } from "../../harness-runtime/requests.ts";
import { messageAuthorKinds, storedConversationKind } from "../../messaging/input.ts";
import { proposalOutcome } from "../requests/proposals.ts";
import {
  agentRequestKinds,
  agentRequestPayload,
  agentRequestStatuses,
} from "../requests/requests.ts";
import { z } from "zod";

const id = z.uuid();

export const agentSessionKinds = [
  "dm",
  "thread",
  "routine",
  "subscription",
  "memory",
  "task",
] as const;
export type AgentSessionKind = (typeof agentSessionKinds)[number];

export type DmSessionKey = `dm:${string}`;
export type ThreadSessionKey = `thread:${string}`;
export type TaskSessionKey = `task:${string}`;
export type RoutineSessionKey = `routine:${string}`;
export type SubscriptionSessionKey = `subscription:${string}`;
export type MemorySessionKey = `memory:${string}`;
export type AgentSessionKey =
  | DmSessionKey
  | ThreadSessionKey
  | TaskSessionKey
  | RoutineSessionKey
  | SubscriptionSessionKey
  | MemorySessionKey;

/** Message sessions use the thread root. Unthreaded DM work uses the conversation. */
export const sessionKeys = {
  dm: (rootMessageOrConversationId: string): DmSessionKey => `dm:${rootMessageOrConversationId}`,
  thread: (rootMessageId: string): ThreadSessionKey => `thread:${rootMessageId}`,
  task: (taskId: string): TaskSessionKey => `task:${taskId}`,
  routine: (routineId: string, revision?: number): RoutineSessionKey =>
    `routine:${routineId}${revision === undefined ? "" : `:${revision}`}`,
  subscription: (subscriptionId: string): SubscriptionSessionKey =>
    `subscription:${subscriptionId}`,
  memory: (userAgentId: string): MemorySessionKey => `memory:${userAgentId}`,
} satisfies Record<AgentSessionKind, (id: string) => AgentSessionKey>;

const sessionKeyPattern = /^(dm|thread|routine|subscription|memory|task):(.+)$/;

/** The session kind and record ID in a session key, or null when it is not one. */
export function parseSessionKey(key: string): { kind: AgentSessionKind; id: string } | null {
  const match = sessionKeyPattern.exec(key);
  if (!match) return null;
  const [recordId, ...suffix] = match[2]!.split(":");
  if (!id.safeParse(recordId).success) return null;
  if (
    suffix.length &&
    (match[1] !== "routine" || suffix.length !== 1 || !/^[1-9][0-9]*$/.test(suffix[0]!))
  )
    return null;
  // SAFETY: the pattern only matches the session kinds listed in agentSessionKinds.
  return { kind: match[1] as AgentSessionKind, id: recordId! };
}

export const sessionKey = z
  .string()
  .max(200)
  .pipe(z.templateLiteral([z.enum(agentSessionKinds), ":", z.string()]))
  .refine((key) => parseSessionKey(key) !== null, "Invalid session key");

export type MainFolderKey = `main:${string}`;
export type AgentFolderKey = MainFolderKey | MemorySessionKey;

/** The shared working folder; execution limits are per session and per agent. */
export const folderKeys = {
  main: (userAgentId: string): MainFolderKey => `main:${userAgentId}`,
  memory: sessionKeys.memory,
};

export const folderKey = z.templateLiteral([z.enum(["main", "memory"]), ":", z.string()]);

export type MessageWakeDedupeKey = `msg:${string}`;
export type AnswerWakeDedupeKey = `answer:${string}`;
export type ApprovalWakeDedupeKey = `approval:${string}`;
export type ThreadContextWakeDedupeKey = `thread-context:${string}:${string}`;
export type RoutineWakeDedupeKey = `${RoutineSessionKey}:${number}:${string}`;
export type RecoveryWakeDedupeKey = `recovery:${string}:${number}`;
export type EpochWakeDedupeKey = `epoch:${string}:${number}`;
export type ReflectWakeDedupeKey = `reflect:${string}`;
export type RecordEventWakeDedupeKey = `record:${string}:${string}`;
export type SelfWakeDedupeKey = `wake:${string}`;
export type SubscriptionEventWakeDedupeKey = `${SubscriptionSessionKey}:${string}`;
export type SubscriptionReviewWakeDedupeKey = `subscription-review:${string}:${string}`;
export type WakeDedupeKey =
  | MessageWakeDedupeKey
  | AnswerWakeDedupeKey
  | ApprovalWakeDedupeKey
  | ThreadContextWakeDedupeKey
  | RoutineWakeDedupeKey
  | RecoveryWakeDedupeKey
  | EpochWakeDedupeKey
  | ReflectWakeDedupeKey
  | RecordEventWakeDedupeKey
  | SelfWakeDedupeKey
  | SubscriptionEventWakeDedupeKey
  | SubscriptionReviewWakeDedupeKey;

/** Unique per agent, so a repeated event never creates a second work item. */
export const wakeDedupeKeys = {
  message: (messageId: string): MessageWakeDedupeKey => `msg:${messageId}`,
  answer: (requestId: string): AnswerWakeDedupeKey => `answer:${requestId}`,
  approval: (requestId: string): ApprovalWakeDedupeKey => `approval:${requestId}`,
  /** Passive thread messages for one live turn, keyed by the first message of the batch. */
  threadContext: (turnId: string, messageId: string): ThreadContextWakeDedupeKey =>
    `thread-context:${turnId}:${messageId}`,
  routine: (routineId: string, revision: number, scheduledAt: string): RoutineWakeDedupeKey =>
    `${sessionKeys.routine(routineId)}:${revision}:${scheduledAt}`,
  recovery: (turnId: string, attempt: number): RecoveryWakeDedupeKey =>
    `recovery:${turnId}:${attempt}`,
  epoch: (sessionId: string, epoch: number): EpochWakeDedupeKey => `epoch:${sessionId}:${epoch}`,
  reflect: (through: string): ReflectWakeDedupeKey => `reflect:${through}`,
  recordEvent: (entityId: string, activityId: string): RecordEventWakeDedupeKey =>
    `record:${entityId}:${activityId}`,
  selfWake: (requestId: string): SelfWakeDedupeKey => `wake:${requestId}`,
  /** One item per batch of matched events, keyed by the batch's first activity or message. */
  subscriptionEvent: (
    subscriptionId: string,
    firstActivityOrMessageId: string,
  ): SubscriptionEventWakeDedupeKey =>
    `${sessionKeys.subscription(subscriptionId)}:${firstActivityOrMessageId}`,
  subscriptionReview: (
    conversationId: string,
    period: string,
  ): SubscriptionReviewWakeDedupeKey => `subscription-review:${conversationId}:${period}`,
};

/**
 * The decided request behind an answer or approval_result item, for the agent's own home device:
 * what was asked or proposed, the owner's answer, and what happened.
 */
export const agentWakeRequestDetail = z.strictObject({
  id,
  kind: z.enum(agentRequestKinds),
  status: z.enum(agentRequestStatuses),
  /** Questions with their options, or the proposal summary. */
  payload: agentRequestPayload,
  /** The owner's answer to a question. Null for proposals. */
  response: agentRequestResponse.nullable(),
  /** Proposals only: declined, the executed receipt, or why it failed. */
  outcome: proposalOutcome.nullable(),
  anchorMessageId: id.nullable(),
  conversationId: id.nullable(),
  threadId: id.nullable(),
});
export type AgentWakeRequestDetail = z.infer<typeof agentWakeRequestDetail>;

const ref = z.string().min(1);

/** A message body for the home desktop, returned only while the owner can see the message. */
const agentSourceMessage = z.object({
  attachments: z.array(attachmentRef).optional(),
  id: ref,
  conversationId: ref,
  threadId: ref.nullable(),
  conversationName: z.string(),
  conversationKind: storedConversationKind,
  author: z.object({
    actorId: ref,
    name: z.string(),
    kind: z.enum(messageAuthorKinds),
  }),
  body: z.string(),
  createdAt: z.string(),
});
export type AgentSourceMessage = z.infer<typeof agentSourceMessage>;

export const agentSourcesResult = z.object({
  messages: z.array(agentSourceMessage),
  /** Requested IDs that the owner cannot see now, or that do not exist. */
  inaccessible: z.array(ref),
});
export type AgentSourcesResult = z.infer<typeof agentSourcesResult>;
