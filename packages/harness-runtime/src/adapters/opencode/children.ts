import type { AcpUpdate } from "../../acp/driver.ts";
import { toolSummary } from "../../acp/progress.ts";
import { z } from "zod";

// OpenCode v2.4.3 packages/cli/src/acp/child.ts:3 and capabilities.ts:3,11.
// connection.ts sends this method through notify directly, without an "_" prefix.
export const openCodeChildMethod = "opencode/session/child_update";
export const openCodeChildCapability = "opencode/child-session-updates";

const child = z.object({
  rootSessionId: z.string().min(1),
  childSessionId: z.string().min(1),
  parentSessionId: z.string().min(1),
  depth: z.int().positive(),
});

const tool = z.object({
  sessionUpdate: z.enum(["tool_call", "tool_call_update"]),
  toolCallId: z.string().min(1),
  title: z.string().nullish(),
  kind: z.string().nullish(),
  name: z.string().nullish(),
  rawInput: z.unknown().optional(),
  status: z.enum(["pending", "in_progress", "completed", "failed"]).nullish(),
  content: z.array(z.unknown()).nullish(),
  locations: z.array(z.object({ path: z.string() })).nullish(),
});

export const openCodeChildUpdate = z.discriminatedUnion("type", [
  child.extend({
    type: z.literal("status"),
    status: z.enum(["created", "running", "completed", "interrupted", "failed"]),
  }),
  child.extend({ type: z.literal("update"), update: tool.optional().catch(undefined) }),
]);

export type OpenCodeChildUpdate = z.output<typeof openCodeChildUpdate>;

export function openCodeChildProgress(update: z.output<typeof tool>): AcpUpdate {
  // child.ts project() already prefixes tool IDs and titles. Only tool progress is
  // projected: child messages must never become the parent's assistant response.
  const progress: Extract<AcpUpdate, { type: "tool" }> = {
    type: "tool",
    toolCallId: update.toolCallId,
    created: update.sessionUpdate === "tool_call",
  };
  if (update.title) progress.title = update.title;
  if (update.kind) progress.kind = update.kind;
  if (update.name) progress.name = update.name;
  if (update.rawInput != null) progress.rawInput = update.rawInput;
  if (update.status) progress.status = update.status;
  const summary = toolSummary(update.content);
  if (summary !== undefined) progress.summary = summary;
  if (update.locations) progress.target = update.locations[0]?.path ?? null;
  return progress;
}
