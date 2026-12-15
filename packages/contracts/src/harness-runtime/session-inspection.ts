import { z } from "zod";

const cancellationId = z.string().min(1).max(500);
export const harnessCancellationTargetSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("subagent"), sessionId: cancellationId }),
  z.strictObject({
    type: z.literal("tool_call"),
    sessionId: cancellationId,
    toolCallId: cancellationId,
  }),
  z.strictObject({
    type: z.literal("terminal"),
    sessionId: cancellationId,
    terminalId: cancellationId,
  }),
]);
export type HarnessCancellationTarget = z.infer<typeof harnessCancellationTargetSchema>;

const backgroundWorkSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("terminal"), terminalId: z.string() }),
  z.object({ type: z.literal("tool_call"), toolCallId: z.string() }),
  z.object({ type: z.literal("subagent"), sessionId: z.string() }),
  z.object({ type: z.literal("unknown") }),
]);
export type HarnessSessionBackgroundWork = z.infer<typeof backgroundWorkSchema>;

const sessionStateSchema = z.object({
  state: z.enum(["running", "idle", "requires_action", "unknown"]),
  /** Missing means not reported; an empty list means no background work. */
  background: z.array(backgroundWorkSchema).optional(),
  stopReason: z.string().optional(),
});
export type HarnessSessionState = z.infer<typeof sessionStateSchema>;

/** An observation, never a new completion or a guarantee of the next request. */
const sessionStatusSchema = z.object({
  status: z.enum(["open", "saved"]),
  /** Missing does not establish idle. */
  state: sessionStateSchema.optional(),
});
export type HarnessSessionStatus = z.infer<typeof sessionStatusSchema>;

const cursorAnchorSchema = z.union([
  z.object({
    type: z.enum(["user_message", "agent_message", "agent_thought", "session_message"]),
    messageId: z.string(),
    position: z.string(),
  }),
  z.object({ type: z.literal("tool_call"), toolCallId: z.string(), position: z.string() }),
  z.object({ type: z.literal("compaction"), compactionId: z.string(), position: z.string() }),
  // Do not expose extension payloads or metadata from future anchor variants.
  z.object({ type: z.string() }).transform(() => ({ type: "unknown" as const })),
]);

export const harnessSessionInspectionSchema = z.object({
  /** Fresh status from this inspection, absent when the peer does not support it. */
  status: sessionStatusSchema.optional(),
  /** The earlier recovery observation, not confirmed current activity. */
  recoveryStatus: sessionStatusSchema.optional(),
  /** Host-owned active turn identity, not a native session activity snapshot. */
  turnId: z.uuid().optional(),
  cancellable: z.array(harnessCancellationTargetSchema).optional(),
  cursors: z.array(
    z.object({
      /** Agent-owned opaque ID, not a replay cursor. */
      cursorId: z.string(),
      anchor: cursorAnchorSchema,
      capabilities: z.object({ fork: z.boolean() }),
    }),
  ),
});
export type HarnessSessionInspection = z.infer<typeof harnessSessionInspectionSchema>;
