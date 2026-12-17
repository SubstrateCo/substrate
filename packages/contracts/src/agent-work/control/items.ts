import { inboxLanes, inboxSources, inboxStatuses } from "../sessions/turns.ts";
import { agentWakeRequestDetail } from "../sessions/wakes.ts";
import { subscriptionLimits } from "../subscriptions.ts";
import { z } from "zod";

/** A server ID in a response. The host does not check its format. */
export const ref = z.string().min(1);

/** The most message IDs in one passive thread_context item. */
export const threadContextBatchLimit = 20;

const decisionOverhead = z
  .strictObject({
    tokens: z.number().int().nonnegative(),
    elapsedMs: z.number().int().nonnegative(),
  })
  .optional();

const inboxSourceRefSchema = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("agent_message"),
    reason: z.literal("inferred").optional(),
    overhead: decisionOverhead,
    messageId: ref,
    conversationId: ref,
    threadId: ref.nullable(),
    senderTurnId: ref,
  }),
  z.strictObject({
    source: z.literal("thread_context"),
    messageIds: z.array(ref).min(1).max(threadContextBatchLimit),
    targetTurnId: ref,
    conversationId: ref,
    threadId: ref,
  }),
  z.strictObject({
    source: z.literal("owner_message"),
    overhead: decisionOverhead,
    reason: z.enum(["mention", "direct_message", "inferred"]).optional(),
    messageId: ref,
    conversationId: ref,
    threadId: ref.nullable(),
  }),
  z.strictObject({ source: z.literal("answer"), requestId: ref, anchorMessageId: ref.nullable() }),
  z.strictObject({
    source: z.literal("approval_result"),
    requestId: ref,
    anchorMessageId: ref.nullable(),
  }),
  z.strictObject({
    source: z.literal("routine"),
    routineId: ref,
    revision: z.number().int(),
    scheduledAt: z.string(),
  }),
  z.strictObject({ source: z.literal("recovery"), turnId: ref }),
  z.strictObject({ source: z.literal("epoch"), fromEpoch: z.number().int().min(0) }),
  z.strictObject({ source: z.literal("reflect"), through: ref }),
  z.strictObject({ source: z.literal("record_event"), entityId: ref, activityId: ref }),
  z.strictObject({ source: z.literal("self_wake"), setInTurnId: ref }),
  z.strictObject({
    source: z.literal("subscription_event"),
    subscriptionId: ref,
    revision: z.number().int().positive().optional(),
    thread: z
      .strictObject({
        id: ref,
        root: z.boolean(),
        sealed: z.literal(true).optional(),
      })
      .optional(),
    activityIds: z.array(ref).max(subscriptionLimits.eventIds),
    messageIds: z.array(ref).max(subscriptionLimits.eventIds),
    more: z.number().int().min(0),
  }),
  z.strictObject({
    source: z.literal("subscription_review"),
    reason: z.enum(["setup", "weekly"]),
    period: z.string(),
    subscriptions: z.array(ref).max(subscriptionLimits.perAgent).optional(),
    review: z
      .strictObject({
        since: z.iso.datetime(),
        through: z.iso.datetime(),
        previousTurnId: ref.nullable(),
        messageIds: z.array(ref).max(21),
        more: z.boolean(),
        messageCursor: z.strictObject({ at: z.iso.datetime(), id: ref }).optional(),
      })
      .optional(),
  }),
]);

/** A work item as the host runs it: in a claimed batch, or steered into a live turn. */
export const hostItem = z.object({
  id: ref,
  sessionId: ref,
  source: z.enum(inboxSources),
  sourceRef: inboxSourceRefSchema,
  /**
   * Text the server owns, such as a routine prompt or a resume note. Message
   * bodies are never here: load them with /device/sources, which re-checks access.
   */
  body: z.string().nullable(),
  lane: z.enum(inboxLanes),
  status: z.enum(inboxStatuses),
  /** Sent into a live turn with steer, not as the turn's first input. */
  steered: z.boolean(),
  /** The decided request of an answer or approval_result item. */
  request: agentWakeRequestDetail.nullable(),
  createdAt: z.string(),
});
export type HostItem = z.infer<typeof hostItem>;
