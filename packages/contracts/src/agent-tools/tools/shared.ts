import { permissionLevels } from "../../access/levels.ts";
import type { AppId } from "../../apps/index.ts";
import type { JsonObject, ToolOutputPolicy } from "../../harness-runtime/mcp/tools.ts";
import type { JsonValue } from "../../json.ts";
import { messageAuthorKinds } from "../../messaging/input.ts";
import { actorTypes, type EntityType } from "../../records/registry.ts";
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
   * The write changes only the agent's own work, such as its wakes. It never waits for
   * approval, also in background turns.
   */
  ownWork?: true;
  outputPolicy?: ToolOutputPolicy;
  /** Tool input is a JSON object; the MCP servers parse calls with it. */
  input: z.ZodType<JsonObject>;
  output: z.ZodType;
  /**
   * Messages and requests published by a successful call, named by fields in its output. A
   * message's `body` names the input field with its text, which the host keeps as turn evidence.
   */
  publishes?: readonly (
    | { kind: "message"; id: string; conversationId: string; threadId: string; body?: string }
    | { kind: "request"; id: string; requestKind: "question" | "proposal" }
  )[];
  /**
   * The records, messages and channels the call names in its input. A proposal checks `access`
   * before it waits for the owner. A replay checks readability, or current channel ownership.
   */
  targets?: readonly ToolTarget[];
  /**
   * The record a successful call creates, named by a field path in its output. `type` is left out
   * when the input chooses among several types.
   */
  creates?: { field: string; type?: EntityType };
  /**
   * Other records the output names. A replayed call returns the stored output only while the
   * agent can still read each of them.
   */
  shows?: readonly { field: string; type: EntityType }[];
}

/**
 * A record, message or channel that a tool input names. `field` is a path such as `taskId`,
 * `file.messageId` or `mutations[].rowId`, where `[]` reads every item of a list.
 */
export type ToolTarget = (
  | { field: string; access: "view" | "edit" | "owner"; type: EntityType | readonly EntityType[] }
  /** A message the agent must be able to open in its organization. */
  | { field: string; access: "message" }
  /** A channel whose current owner is the caller, or the agent's owner. */
  | { field: string; access: "channel_owner" }
  /** A conversation the caller can open. */
  | { field: string; access: "conversation" }
) & {
  /** false: a replay does not check the target, because the call can end the agent's access. */
  replay?: false;
};

const fields = z.record(z.string(), z.unknown());
const list = z.array(z.unknown());
const text = z.string();

/**
 * The IDs at a field path in a parsed tool input or output. A missing or null value yields
 * nothing.
 */
export function fieldValues(value: JsonValue, field: string): string[] {
  let found: readonly unknown[] = [value];
  for (const part of field.split(".")) {
    const each = part.endsWith("[]");
    const key = each ? part.slice(0, -2) : part;
    found = found.flatMap((item) => {
      const object = fields.safeParse(item);
      if (!object.success) return [];
      if (!each) return [object.data[key]];
      const items = list.safeParse(object.data[key]);
      return items.success ? items.data : [];
    });
  }
  return found.flatMap((item) => {
    const id = text.safeParse(item);
    return id.success ? [id.data] : [];
  });
}

export const id = z.uuid();
export const timestamp = utcTimestamp;
export const level = z.enum(permissionLevels);
/** People with direct access to a table or interface. */
export const members = z.array(z.object({ actorEntityId: id, level }));
/** A customer record as the contact and company handlers return it. */
export const jsonRecord = z.record(z.string(), z.json());
export const recordResult = z.object({ record: z.object({ entityId: id }).catchall(z.json()) });
export const actorType = z.enum(actorTypes);
export const actor = z.object({ id, name: z.string(), type: actorType });
export const author = actor.extend({
  kind: z
    .enum(messageAuthorKinds)
    .describe("owner: your owner. member: another person. agent: an agent."),
});

/** Free text for record lists; an empty query leaves the list unfiltered. */
export const queryInput = {
  query: z.string().trim().max(200).optional().describe("Words to match, ignoring case."),
};

export const pageInput = {
  cursor: z.string().max(2000).optional().describe("nextCursor from the previous page."),
  limit: z.number().int().min(1).max(100).default(25).describe("Items per page, 1 to 100."),
};
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/** Write schemas keyed by their `action` literal, so a tool can derive its input from one. */
export const byAction = <S extends z.ZodObject<{ action: z.ZodLiteral<string> }>>(
  schemas: readonly S[],
) =>
  // SAFETY: each union member is keyed by its own literal discriminator.
  Object.fromEntries(schemas.map((schema) => [schema.shape.action.value, schema])) as {
    [K in S as K["shape"]["action"]["value"]]: K;
  };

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
  "A new UUID for each new action. Reuse it only to retry the same call.",
);
/** threadId is the root message ID for a reply and null for a top-level message. */
export const messageRef = z.object({
  type: z.literal("message"),
  id,
  conversationId: id,
  threadId: id.nullable(),
});
/** List views cut long text. read_thread and get_record return it in full. */
export const excerpt = { text: z.string(), truncated: z.boolean() };
