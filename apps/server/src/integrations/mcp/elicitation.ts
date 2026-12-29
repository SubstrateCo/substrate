import { ManagedMcpTransportError } from "./egress";
import { boundedSchemaValidator, type ToolArguments } from "./tool-policy";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  CallToolResultSchema,
  ElicitRequestSchema,
  type ElicitResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const field = z.strictObject({
  title: z.string().optional(),
  description: z.string().optional(),
  type: z.enum(["boolean", "string"]),
  enum: z.array(z.string().min(1)).min(1).max(4).optional(),
  enumNames: z.array(z.string().min(1)).optional(),
  oneOf: z
    .array(z.object({ const: z.string().min(1), title: z.string().min(1) }))
    .min(1)
    .max(4)
    .optional(),
});

const form = z.object({
  mode: z.literal("form").optional(),
  message: z.string().min(1),
  requestedSchema: z.strictObject({
    type: z.literal("object"),
    properties: z.record(z.string().min(1), field),
    required: z.array(z.string()).optional(),
    additionalProperties: z.literal(false).optional(),
  }),
});

export type Form = z.infer<typeof form>;
export type Invocation = {
  elicit?: (prompt: Form, signal: AbortSignal) => Promise<ElicitResult>;
  signal?: AbortSignal;
  reviewedWrite?: boolean;
};

const challenge = z.object({
  resultType: z.literal("input_required"),
  requestState: z.string().min(1).max(32768),
  inputRequests: z.record(
    z.string().min(1).max(200),
    z.object({
      method: z.literal("elicitation/create"),
      params: form,
    }),
  ),
});

// A provider may echo continuation tokens in its next message or tool output.
function rejectStateEcho(text: string, states: Set<string>) {
  for (const state of states) {
    const encoded = JSON.stringify(state);
    if (text.includes(state.length < 8 ? encoded : encoded.slice(1, -1)))
      throw new ManagedMcpTransportError("unexpected_state");
  }
}
export const formCapabilities = { elicitation: { form: {} } };
export const clientInfo = { name: "substrate-managed-gateway", version: "1.0.0" };

// SDK v1 handles reverse requests. Its callTool result parser cannot represent
// input_required, so validate intermediate and terminal results separately.
export async function invoke(
  client: Client,
  tool: Tool,
  args: ToolArguments,
  input: Invocation & { beforeDispatch?: () => Promise<void> },
  signal: AbortSignal,
) {
  const validate = tool.outputSchema && boundedSchemaValidator.getValidator(tool.outputSchema);
  if (tool.execution?.taskSupport === "required") throw new ManagedMcpTransportError("task");
  const controller = new AbortController();
  const active = AbortSignal.any([controller.signal, signal]);
  const states = new Set<string>();
  const prompt = { pending: false, dismissed: false };
  let count = 0;
  const ask = async (request: Form, cancellation: AbortSignal): Promise<ElicitResult> => {
    const unavailable = prompt.pending || prompt.dismissed;
    if (!input.elicit || unavailable || ++count > 4)
      throw new ManagedMcpTransportError("elicitation");
    prompt.pending = true;
    try {
      cancellation.throwIfAborted();
      if (states.size) rejectStateEcho(JSON.stringify(request), states);
      const answer = await input.elicit(request, cancellation);
      cancellation.throwIfAborted();
      prompt.dismissed = answer.action !== "accept";
      return answer;
    } finally {
      prompt.pending = false;
    }
  };
  const params = {
    name: tool.name,
    arguments: structuredClone(args),
    ...(input.elicit && {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": formCapabilities,
        "io.modelcontextprotocol/clientInfo": clientInfo,
      },
    }),
  };
  const responses = new Map<string, ElicitResult>();
  let requestState: string | undefined;
  try {
    await input.beforeDispatch?.();
    if (input.elicit) {
      client.setRequestHandler(ElicitRequestSchema, async (request, extra) => {
        const cancellation = AbortSignal.any([active, extra.signal]);
        try {
          const answer = await ask(form.parse(request.params), cancellation);
          await input.beforeDispatch?.();
          cancellation.throwIfAborted();
          return answer;
        } catch {
          controller.abort();
          return { action: "cancel" };
        }
      });
    }
    for (;;) {
      active.throwIfAborted();
      const raw = await client.request(
        {
          method: "tools/call",
          params: {
            ...params,
            ...(requestState && { requestState, inputResponses: Object.fromEntries(responses) }),
          },
        },
        z.looseObject({ resultType: z.enum(["complete", "input_required"]).optional() }),
        {
          signal: active,
          timeout: input.elicit ? 50_000 : 10_000,
        },
      );
      if (prompt.pending) throw new ManagedMcpTransportError("elicitation");
      if (raw.resultType !== "input_required") {
        if (requestState && raw.resultType !== "complete")
          throw new ManagedMcpTransportError("incomplete");
        if ("inputRequests" in raw || "requestState" in raw || "inputResponses" in raw)
          throw new ManagedMcpTransportError("unexpected_state");
        const result = CallToolResultSchema.parse(raw);
        if (states.size) rejectStateEcho(JSON.stringify(result), states);
        if (
          validate &&
          (result.structuredContent ? !validate(result.structuredContent).valid : !result.isError)
        )
          throw new ManagedMcpTransportError("output");
        return result;
      }
      const next = challenge.parse(raw);
      const entries = Object.entries(next.inputRequests);
      if (!entries.length || entries.length + count > 4 || states.has(next.requestState))
        throw new ManagedMcpTransportError("elicitation");
      requestState = next.requestState;
      states.add(requestState);
      for (const [key, request] of entries) {
        const answer = await ask(request.params, active);
        responses.set(key, answer);
        if (prompt.dismissed) break;
      }
      await input.beforeDispatch?.();
    }
  } finally {
    controller.abort();
  }
}
