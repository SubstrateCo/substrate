import { harnessKinds } from "../../harness-runtime/kinds.ts";
import { quotaFailureSchema, quotaSnapshotSchema } from "../../harness-runtime/quota.ts";
import { organizationId } from "../../workspace.ts";
import {
  turnAttentionReasons,
  turnInterruptions,
  turnOutcomes,
  turnProgressStates,
} from "../sessions/turns.ts";
import { agentActivityMaxLength } from "../status.ts";
import { turnSourceMessageSchema, turnUsageSchema } from "./turns.ts";
import { z } from "zod";

const id = z.uuid();
const device = { organizationId, installationId: id };
/** Host command data without the device fields supplied separately by the caller's scope. */
export type HostCommandBody<T> = Omit<T, keyof typeof device>;
const attempt = z.number().int().min(1).max(1000);
const itemIds = (max: number) => z.array(id).max(max).default([]);
const decidedRequestIds = z.array(id).max(100).optional();
export const hostQuotaInput = z.strictObject({
  ...device,
  userAgentId: id,
  harness: z.enum(harnessKinds),
  connectionId: id,
  snapshot: quotaSnapshotSchema.nullable(),
  receivedAt: z.iso.datetime({ offset: true }),
});
export type HostQuotaInput = z.output<typeof hostQuotaInput>;
export const memoryScopeRef = z.strictObject({
  userAgentId: id,
  kind: z.enum(["routine", "subscription"]),
  id,
});

/** POST /host/reconcile: execution facts, then the server's next work decisions. */
export const hostReconcileInput = z.strictObject({
  ...device,
  /** Folders still in use locally, including attempts the server may have ended. */
  busySessionIds: z.array(z.string().min(1).max(200)).max(20).default([]),
  /** Local memory scopes to check against server-owned records. No memory text leaves the host. */
  memoryScopes: z.array(memoryScopeRef).max(1000).optional(),
  turns: z
    .array(
      z.strictObject({
        turnId: id,
        attempt,
        /** The harness proved it can take input during this attempt. */
        harnessCanSteer: z.boolean(),
        /** Decisions held by a tool call, or already received inline. */
        awaitingRequestIds: itemIds(100),
      }),
    )
    .max(20)
    .default([]),
});

/** POST /host/turns/:id/start */
export const hostStartInput = z.strictObject({
  ...device,
  attempt,
  /** Batch items whose source the owner cannot see any more. They are dropped first. */
  droppedItemIds: itemIds(20),
  /** The turn's visible source messages, for placement. Recorded when the turn starts running. */
  sourceMessages: z.array(turnSourceMessageSchema).max(100).optional(),
});

/** POST /host/turns/:id/progress */
export const hostProgressInput = z.strictObject({
  ...device,
  attempt,
  /** waiting: the turn waits for the owner. running: it runs again. */
  state: z.enum(turnProgressStates).optional(),
  activity: z.string().max(agentActivityMaxLength).nullable().optional(),
  usage: turnUsageSchema.optional(),
  /** The turn's visible source messages, for placement. Recorded once, before the turn runs. */
  sourceMessages: z.array(turnSourceMessageSchema).max(100).optional(),
  /** Items the harness reported as read. */
  consumedItemIds: itemIds(100),
  /** The turn was told to wrap up, so it never continues by itself. */
  wrappedUp: z.literal(true).optional(),
});

/** POST /host/turns/:id/finish */
export const hostFinishInput = z.strictObject({
  ...device,
  attempt,
  status: z.enum(["completed", "cancelled", "interrupted", "needs_attention", "failed"]),
  outcome: z.enum(turnOutcomes).nullable().default(null),
  error: z.string().max(2000).nullable().default(null),
  quotaFailure: quotaFailureSchema.nullable().optional(),
  attentionReason: z.enum(turnAttentionReasons).nullable().default(null),
  /** Who ended the turn early, when it ended early. */
  interruption: z.enum(turnInterruptions).nullable().default(null),
  /** Items the harness reported as read. */
  consumedItemIds: itemIds(100),
  /** Steered items that an interrupt receipt reported as still queued. */
  stillQueuedItemIds: itemIds(100),
  decidedRequestIds,
  usage: turnUsageSchema.nullable().default(null),
  /** Queues a recovery item, so that the session's next turn continues this turn's work. */
  resume: z.string().min(1).max(2000).optional(),
});

/** POST /host/turns/:id/retry-later: the turn could not start for a passing reason. */
export const hostRetryLaterInput = z.strictObject({
  ...device,
  attempt,
  delayMs: z
    .number()
    .int()
    .min(0)
    .max(60 * 60_000),
});

/** POST /host/turns/:id/recover: the turn's harness process died. */
export const hostRecoverInput = z.strictObject({
  ...device,
  attempt,
  /** The host's transcript has a tool call of this attempt that never finished. */
  unfinishedTool: z.boolean(),
  /**
   * Every unfinished call is a single Substrate tool call. The server runs each of those in one
   * transaction and replays a write by its request ID, so the turn can continue.
   */
  unfinishedToolReplayable: z.boolean().optional(),
});

/** A stable item or approval ID identifies the input, independently of its delivery channel. */
export const inputReceipt = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("item"),
    id,
    result: z.enum(["delivered", "undelivered", "uncertain", "inaccessible"]),
  }),
  z.strictObject({ kind: z.literal("approval"), id }),
]);
export type InputReceipt = z.output<typeof inputReceipt>;

/** POST /host/receipts: evidence that input reached (or did not reach) an attempt. */
export const hostReceiptInput = z.strictObject({
  ...device,
  turnId: id,
  attempt,
  receipt: inputReceipt,
});
export type HostReceiptInput = z.output<typeof hostReceiptInput>;

/** POST /host/items: work the host creates. Only epoch handoffs. */
export const hostSubmitItemInput = z.strictObject({
  ...device,
  sessionId: id,
  source: z.literal("epoch"),
  /** The host's epoch that the handoff ends. */
  fromEpoch: z.number().int().min(0),
  body: z.string().trim().min(1).max(20_000),
});

/** POST /host/reflect: a background review of the local transcript through this cursor. */
export const hostSubmitReflectInput = z.strictObject({
  ...device,
  userAgentId: id,
  capacityRestored: z.strictObject({ turnId: id, attempt }).optional(),
  through: z.string().min(1).max(200),
});

export type HostFinishInput = z.output<typeof hostFinishInput>;
export type HostStartInput = z.output<typeof hostStartInput>;
export type HostProgressInput = z.output<typeof hostProgressInput>;
export type HostReconcileInput = z.output<typeof hostReconcileInput>;
