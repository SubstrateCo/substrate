import type { localToolCall, mcpCall } from "./tools/registry.ts";
import { z } from "zod";

export type { TurnContext } from "./turn-context.ts";

export type WorkspaceApiRequest = z.infer<typeof mcpCall>;
export const workspaceApiResult = z.discriminatedUnion("success", [
  z.object({ success: z.literal(true), data: z.json() }),
  z.object({
    success: z.literal(false),
    error: z.object({
      code: z.string(),
      message: z.string(),
      /** APPROVAL_PENDING only: the proposal request that waits for the owner. */
      requestId: z.string().optional(),
    }),
  }),
]);
export type WorkspaceApiResult = z.infer<typeof workspaceApiResult>;
export type WorkspaceApiProxy = (request: WorkspaceApiRequest) => Promise<WorkspaceApiResult>;

/** Local tools return the same result shape as workspace calls. */
export type LocalToolRequest = z.infer<typeof localToolCall>;
export type LocalToolProxy = (request: LocalToolRequest) => Promise<WorkspaceApiResult>;
