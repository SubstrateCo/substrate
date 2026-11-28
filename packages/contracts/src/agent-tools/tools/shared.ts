import type { AppId } from "../../apps/index.ts";
import type { JsonObject, ToolOutputPolicy } from "../../harness-runtime/tools.ts";
import { utcTimestamp } from "../../timestamps.ts";
import { z } from "zod";

export interface ToolDefinition {
  requiredApps?: readonly AppId[];
  title: string;
  description: string;
  readOnly: boolean;
  /** Needs an agent execution context, not a signed-in workspace viewer. */
  agentOnly?: true;
  /** Repeating the same call has no further effect. Tools with requestId replay their result. */
  idempotent?: boolean;
  /** The call can overwrite or remove existing data. */
  destructive?: boolean;
  /**
   * owner: every agent call waits for the owner's approval. The server stores it as a proposal
   * and the call returns APPROVAL_PENDING; approval runs exactly that call.
   */
  approval?: "owner";
  /**
   * The write runs only in a live interactive turn. Background turns cannot make it.
   */
  liveTurnOnly?: true;
  /**
   * The write changes only the agent's own work, such as its helpers. It never waits for
   * approval, also in background turns.
   */
  ownWork?: true;
  outputPolicy?: ToolOutputPolicy;
  /** Tool input is a JSON object; the MCP servers parse calls with it. */
  input: z.ZodType<JsonObject>;
  output: z.ZodType;
  /** Records created or published by a successful call, named by fields in its output. */
  publishes?: readonly (
    | { kind: "message"; id: string; conversationId: string; threadId: string }
    | { kind: "task"; id: string }
    | { kind: "request"; id: string; requestKind: "question" | "proposal" }
  )[];
}

export const id = z.uuid();
export const timestamp = utcTimestamp;
export const actor = z.object({ id, name: z.string(), type: z.enum(["human", "agent"]) });
const authorKinds = ["owner", "member", "agent"] as const;
export const author = actor.extend({
  kind: z.enum(authorKinds).describe("owner: your owner. member: another person. agent: an agent."),
});

export const pageInput = {
  cursor: z
    .string()
    .max(2000)
    .optional()
    .describe("nextCursor from the previous page. Keep the other inputs the same."),
  limit: z.number().int().min(1).max(100).default(25).describe("Items per page, 1 to 100."),
};
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

const time = {
  since: timestamp.optional().describe("Include items created at or after this time (ISO 8601)."),
  until: timestamp.optional().describe("Include items created before this time (ISO 8601)."),
};
const timeWindow = z.object(time);
/** Adds an optional since/until window and rejects reversed windows. */
export const timed = <T extends Record<string, z.ZodType>>(fields: T) =>
  z
    .object({ ...fields, ...time })
    .strict()
    .refine((value) => {
      const { since, until } = timeWindow.parse(value);
      return !since || !until || Date.parse(since) < Date.parse(until);
    }, "since must precede until");

export const requestId = id.describe(
  "Generate a new UUID for each new action. Reuse it only to retry the same call with the same input.",
);
/** threadId is the root message ID for a reply and null for a top-level message. */
export const messageRef = z.object({
  type: z.literal("message"),
  id,
  conversationId: id,
  threadId: id.nullable(),
});
/** List views cut long text. read_thread and get_task return it in full. */
export const excerpt = { text: z.string(), truncated: z.boolean() };
