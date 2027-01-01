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

export type AgentSessionKey<Kind extends AgentSessionKind = AgentSessionKind> = `${Kind}:${string}`;

/** Message sessions use the thread root. Unthreaded DM work uses the conversation. */
export const sessionKeys = {
  dm: (rootMessageOrConversationId: string): AgentSessionKey<"dm"> =>
    `dm:${rootMessageOrConversationId}`,
  thread: (rootMessageId: string): AgentSessionKey<"thread"> => `thread:${rootMessageId}`,
  task: (taskId: string): AgentSessionKey<"task"> => `task:${taskId}`,
  routine: (routineId: string, revision?: number): AgentSessionKey<"routine"> =>
    `routine:${routineId}${revision === undefined ? "" : `:${revision}`}`,
  subscription: (subscriptionId: string): AgentSessionKey<"subscription"> =>
    `subscription:${subscriptionId}`,
  memory: (userAgentId: string): AgentSessionKey<"memory"> => `memory:${userAgentId}`,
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

type AgentFolderKind = "main" | "memory";
export type AgentFolderKey<Kind extends AgentFolderKind = AgentFolderKind> = `${Kind}:${string}`;

/** The shared working folder; execution limits are per session and per agent. */
export const folderKeys = {
  main: (userAgentId: string): AgentFolderKey<"main"> => `main:${userAgentId}`,
  memory: sessionKeys.memory,
};

export const folderKey = z.templateLiteral([z.enum(["main", "memory"]), ":", z.string()]);

type EventWakeDomain = "msg" | "answer" | "approval" | "wake" | "reflect";
type AttemptWakeDomain = "recovery" | "epoch";
type ContextWakeDomain = "thread-context" | "record" | "subscription-review";
export type EventWakeDedupeKey<Domain extends EventWakeDomain = EventWakeDomain> =
  `${Domain}:${string}`;
export type AttemptWakeDedupeKey<Domain extends AttemptWakeDomain = AttemptWakeDomain> =
  `${Domain}:${string}:${number}`;
export type ContextWakeDedupeKey<Domain extends ContextWakeDomain = ContextWakeDomain> =
  `${Domain}:${string}:${string}`;
export type RoutineWakeDedupeKey = `${AgentSessionKey<"routine">}:${number}:${string}`;
export type SubscriptionEventWakeDedupeKey = `${AgentSessionKey<"subscription">}:${string}`;
export type WakeDedupeKey =
  | EventWakeDedupeKey
  | AttemptWakeDedupeKey
  | ContextWakeDedupeKey
  | RoutineWakeDedupeKey
  | SubscriptionEventWakeDedupeKey;

/** Unique per agent, so a repeated event never creates a second work item. */
export const wakeDedupeKeys = {
  message: (messageId: string): EventWakeDedupeKey<"msg"> => `msg:${messageId}`,
  answer: (requestId: string): EventWakeDedupeKey<"answer"> => `answer:${requestId}`,
  approval: (requestId: string): EventWakeDedupeKey<"approval"> => `approval:${requestId}`,
  /** Passive thread messages for one live turn, keyed by the first message of the batch. */
  threadContext: (turnId: string, messageId: string): ContextWakeDedupeKey<"thread-context"> =>
    `thread-context:${turnId}:${messageId}`,
  routine: (routineId: string, revision: number, scheduledAt: string): RoutineWakeDedupeKey =>
    `${sessionKeys.routine(routineId)}:${revision}:${scheduledAt}`,
  recovery: (turnId: string, attempt: number): AttemptWakeDedupeKey<"recovery"> =>
    `recovery:${turnId}:${attempt}`,
  epoch: (sessionId: string, epoch: number): AttemptWakeDedupeKey<"epoch"> =>
    `epoch:${sessionId}:${epoch}`,
  reflect: (through: string): EventWakeDedupeKey<"reflect"> => `reflect:${through}`,
  recordEvent: (entityId: string, activityId: string): ContextWakeDedupeKey<"record"> =>
    `record:${entityId}:${activityId}`,
  selfWake: (requestId: string): EventWakeDedupeKey<"wake"> => `wake:${requestId}`,
  /** One item per batch of matched events, keyed by the batch's first activity or message. */
  subscriptionEvent: (
    subscriptionId: string,
    firstActivityOrMessageId: string,
  ): SubscriptionEventWakeDedupeKey =>
    `${sessionKeys.subscription(subscriptionId)}:${firstActivityOrMessageId}`,
  subscriptionReview: (
    conversationId: string,
    period: string,
  ): ContextWakeDedupeKey<"subscription-review"> =>
    `subscription-review:${conversationId}:${period}`,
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
