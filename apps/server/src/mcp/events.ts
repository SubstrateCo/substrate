import { wakeEvent, wakeEventName } from "@substrate/contracts/external-assistants";
import type { JsonValue } from "@substrate/contracts/json";
import type { ExternalAssistantIdentity } from "@substrate/database/external-assistants";

import type { EventSubscriptions } from "./event-subscriptions";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

/*
 * MCP Events (webhook delivery only), in the draft form ChatGPT implements:
 * https://developers.openai.com/plugins/build/mcp-events. The SDK has no support, so the three
 * methods are plain request handlers. The final extension (SEP-3415, `io.modelcontextprotocol/
 * events` under `capabilities.extensions`, results with `resultType`) needs protocol 2026-07-28,
 * which this endpoint does not speak yet.
 */

/**
 * The draft's error codes, which ChatGPT documents (CallbackEndpointError is -32015). SEP-3415
 * renumbered the same five errors to -32023 (NotFound) through -32027 (CallbackEndpointError),
 * because the specification never assigns -32000 to -32019; move with ChatGPT when it does.
 */
export const eventErrorCodes = {
  notFound: -32011,
  forbidden: -32012,
  resourceExhausted: -32013,
  unsupported: -32014,
  callbackEndpoint: -32015,
} as const;

/** The one event: work waits in the assistant's inbox. IDs and the reason only, no content. */
export const assistantWakeDescriptor = {
  name: wakeEventName,
  description:
    "New work waits in your Substrate inbox: a message, mention, decision or answer for you. The event names the inbox item; read it with get_inbox and get_item_context, then handle it. Events missed during an interruption are not sent again, so also check get_inbox on a schedule.",
  delivery: ["webhook"],
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  payloadSchema: z.toJSONSchema(wakeEvent),
};

const webhookDelivery = z.looseObject({ mode: z.string(), url: z.string() });
const subscribeParams = z.looseObject({
  name: z.string(),
  arguments: z.record(z.string(), z.json()).optional(),
  delivery: webhookDelivery.extend({ secret: z.string() }),
  cursor: z.string().nullable().optional(),
  ttlMs: z.number().int().positive().nullable().optional(),
});
const unsubscribeParams = z.looseObject({
  name: z.string(),
  arguments: z.record(z.string(), z.json()).optional(),
  delivery: webhookDelivery,
});

/** Requests as the SDK routes them. Their params are checked here, as -32602 with the field. */
const request = <M extends string>(method: M) =>
  z.object({ method: z.literal(method), params: z.json().optional() });

function parsed<T extends z.ZodType>(schema: T, params: JsonValue | undefined): z.output<T> {
  const result = schema.safeParse(params ?? {});
  if (result.success) return result.data;
  const fields = result.error.issues
    .map((issue) => `${issue.path.map(String).join(".") || "params"}: ${issue.message}`)
    .join("; ");
  throw new McpError(ErrorCode.InvalidParams, fields);
}

/** The event and arguments a call names, checked against the one event and its empty input. */
function wakeTarget(params: { name: string; arguments?: Record<string, JsonValue> }) {
  if (params.name !== wakeEventName)
    throw new McpError(
      eventErrorCodes.notFound,
      `There is no event named ${JSON.stringify(params.name.slice(0, 128))}. Call events/list.`,
      { kind: "event" },
    );
  if (Object.keys(params.arguments ?? {}).length)
    throw new McpError(ErrorCode.InvalidParams, `${wakeEventName} takes no arguments. Send {}.`);
}

function webhookMode(mode: string) {
  if (mode !== "webhook")
    throw new McpError(
      eventErrorCodes.unsupported,
      `${wakeEventName} is delivered by webhook only.`,
      { feature: "deliveryMode", value: mode.slice(0, 32) },
    );
}

/**
 * Advertises `events` and serves events/list, events/subscribe and events/unsubscribe for the
 * authenticated assistant. The subscription's principal is that assistant, whichever path or
 * credential it called with.
 */
export function serveEvents(
  { server }: McpServer,
  assistant: ExternalAssistantIdentity,
  subscriptions: EventSubscriptions,
) {
  // A variable, not a literal: the SDK's capability type does not know the draft's `events`.
  const capabilities = { tools: {}, events: {} };
  server.registerCapabilities(capabilities);
  server.setRequestHandler(request("events/list"), () => ({ events: [assistantWakeDescriptor] }));
  server.setRequestHandler(request("events/subscribe"), async ({ params }) => {
    const input = parsed(subscribeParams, params);
    wakeTarget(input);
    webhookMode(input.delivery.mode);
    const result = await subscriptions.subscribe(assistant, {
      url: input.delivery.url,
      secret: input.delivery.secret,
      ttlMs: input.ttlMs,
    });
    switch (result.refused) {
      case undefined:
        return {
          id: result.id,
          refreshBefore: result.refreshBefore,
          cursor: null,
          truncated: false,
        };
      case "invalid":
        throw new McpError(ErrorCode.InvalidParams, result.message);
      case "limit":
        throw new McpError(eventErrorCodes.resourceExhausted, result.message, {
          limit: "subscriptions",
          max: result.max,
        });
      case "callback":
        throw new McpError(eventErrorCodes.callbackEndpoint, result.message, {
          reason: result.reason,
        });
    }
  });
  server.setRequestHandler(request("events/unsubscribe"), async ({ params }) => {
    const input = parsed(unsubscribeParams, params);
    wakeTarget(input);
    webhookMode(input.delivery.mode);
    await subscriptions.unsubscribe(assistant, input.delivery.url);
    return {};
  });
}
