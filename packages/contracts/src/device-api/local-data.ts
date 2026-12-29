import { turnUsageSchema } from "../agent-work/control/turns";
import { memoryScopeSchema, memoryText, type MemoryEntry } from "../agent-work/memory";
import { agentRequestKinds } from "../agent-work/requests/requests";
import { turnOutcomes, turnStatuses, type TurnEventView } from "../agent-work/sessions/turns";
import { harnessKinds } from "../harness-runtime/kinds";
import { harnessPlanSchema, toolProgressSchema } from "../harness-runtime/runtime";
import { entityTypes } from "../records/registry";
import { z } from "zod";

/** A local run is an attempt of a server turn; lifecycle remains on the platform server. */
export const deviceRun = z.strictObject({
  turnId: z.uuid(),
  attempt: z.number().int().positive(),
  sessionId: z.string(),
  userAgentId: z.uuid(),
  epoch: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
});
const eventFields = {
  turnId: z.uuid(),
  seq: z.number().int().nonnegative(),
  attempt: z.number().int().positive(),
  itemId: z.string().nullable(),
  createdAt: z.iso.datetime(),
};
const event = <K extends string, D extends z.ZodType>(kind: K, data: D) =>
  z.strictObject({ ...eventFields, kind: z.literal(kind), data });
const output = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("message"),
    id: z.uuid(),
    conversationId: z.uuid(),
    threadId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    body: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("record"),
    entityType: z.enum(entityTypes),
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    body: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("request"),
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    body: z.string().optional(),
  }),
]);
/** Preserve native tool, input and published-record references in the existing transcript model. */
export const deviceTranscriptEntry = z.discriminatedUnion("kind", [
  event("turn_started", z.strictObject({})),
  event("text", z.strictObject({ text: z.string() })),
  event("activity", z.strictObject({ text: z.string() })),
  event(
    "tool_started",
    z.strictObject({ itemType: z.string(), title: z.string(), hostTool: z.boolean().optional() }),
  ),
  event("tool_completed", z.strictObject({ status: z.enum(["completed", "failed", "cancelled"]) })),
  event(
    "tool_updated",
    z.strictObject({
      title: z.string(),
      itemType: z.string(),
      status: toolProgressSchema.optional(),
      summary: z.string().nullable().optional(),
    }),
  ),
  event("plan", z.strictObject({ plan: harnessPlanSchema })),
  event("request", z.strictObject({ requestId: z.uuid(), kind: z.enum(agentRequestKinds) })),
  event("request_resolved", z.strictObject({ requestId: z.uuid() })),
  event("input_submitted", z.strictObject({ inputId: z.string(), text: z.string().optional() })),
  event("input_consumed", z.strictObject({ inputId: z.string() })),
  event("output", output),
  event("usage", z.strictObject({ usage: turnUsageSchema })),
  event("note", z.strictObject({ text: z.string() })),
  event("error", z.strictObject({ code: z.string(), message: z.string() })),
  event(
    "turn_finished",
    z.strictObject({
      status: z.enum(turnStatuses),
      outcome: z.enum(turnOutcomes).nullable(),
      usage: turnUsageSchema.optional(),
      harness: z.enum(harnessKinds).optional(),
      memoryRequired: z.array(z.strictObject({ key: z.string(), free: z.number() })).optional(),
    }),
  ),
]) satisfies z.ZodType<TurnEventView>;

export const deviceMemoryEntry = z.strictObject({
  id: z.uuid(),
  scope: memoryScopeSchema,
  text: memoryText,
  expiresAt: z.iso.datetime().nullable(),
  originTurnId: z.uuid().nullable(),
  originConversationId: z.uuid().nullable(),
  originThreadId: z.uuid().nullable(),
  originPrivate: z.boolean(),
  sources: z.array(
    z.strictObject({
      inputId: z.string().optional(),
      memoryId: z.uuid().nullable(),
      turnId: z.uuid().nullable(),
      conversationId: z.uuid().nullable(),
      threadId: z.uuid().nullable(),
      private: z.boolean(),
    }),
  ),
  createdAt: z.number(),
  updatedAt: z.number(),
}) satisfies z.ZodType<MemoryEntry>;
export const deviceUsageReport = z.strictObject({
  buckets: z.array(z.number()),
  rows: z.array(
    z.strictObject({
      bucket: z.number(),
      userAgentId: z.uuid(),
      harness: z.string().nullable(),
      model: z.string().nullable(),
      turns: z.number(),
      pricedTurns: z.number(),
      costUsd: z.number(),
      tokens: z.number().nullable(),
      input: z.number().nullable(),
      output: z.number().nullable(),
      cacheRead: z.number().nullable(),
      cacheWrite: z.number().nullable(),
      reasoning: z.number().nullable(),
    }),
  ),
});
export type DeviceRun = z.infer<typeof deviceRun>;
export type DeviceTranscriptEntry = z.infer<typeof deviceTranscriptEntry>;
export type DeviceMemoryEntry = z.infer<typeof deviceMemoryEntry>;
