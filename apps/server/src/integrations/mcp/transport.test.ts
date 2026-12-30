import type { JsonValue } from "@substrate/contracts/json";

import { isPublicAddress, safeFetch, validateEndpoint } from "./egress";
import { failure } from "./test-support";
import { boundedSchemaValidator, isReadOnlyTool, validateToolArguments } from "./tool-policy";
import { createRemoteTransport } from "./transport";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  JSONRPCMessageSchema,
  type JSONRPCRequest,
  type InitializeResult,
  type ListToolsResult,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, spyOn, test } from "bun:test";
import { z } from "zod";

const endpoint = "https://tools.example.com/mcp";
const schema = {
  type: "object",
  properties: { query: { type: "string", maxLength: 20 } },
  required: ["query"],
  additionalProperties: false,
} satisfies Tool["inputSchema"];

function upstream(
  options: {
    tools?: Tool[];
    nextCursor?: string;
    sse?: boolean;
    fail?: boolean;
    session?: boolean;
  } = {},
) {
  const calls: Array<Pick<JSONRPCRequest, "method" | "params">> = [];
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    if (options.fail || init.method === "DELETE") throw new Error("secret-token in upstream error");
    const message = JSONRPCMessageSchema.parse(JSON.parse(z.string().parse(init.body)));
    if (!("method" in message)) throw new Error("Expected a request or notification.");
    calls.push(message);
    if (!("id" in message)) return new Response(null, { status: 202 });
    let result: InitializeResult | ListToolsResult | CallToolResult;
    if (message.method === "initialize") {
      result = {
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1" },
      };
    } else if (message.method === "tools/list") {
      result = {
        tools: options.tools ?? [
          { name: "search", annotations: { readOnlyHint: true }, inputSchema: schema },
        ],
      };
      if (options.nextCursor) result.nextCursor = options.nextCursor;
    } else if (message.method === "tools/call") {
      result = { content: [{ type: "text", text: "safe result" }] };
    } else {
      throw new Error(`Unexpected method ${message.method}`);
    }
    const body = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
    return new Response(options.sse ? `event: message\ndata: ${body}\n\n` : body, {
      headers: {
        "content-type": options.sse ? "text/event-stream" : "application/json",
        ...(options.session && { "mcp-session-id": "secret-session" }),
      },
    });
  };
  return { calls, transport: createRemoteTransport(fetch) };
}

describe("managed MCP transport", () => {
  test("transport setup failures are sanitized and leave all 16 operation permits available", async () => {
    const { transport } = upstream();
    const broken = {
      endpoint,
      get headers(): Record<string, string> {
        throw new Error("secret-token");
      },
    };
    const error = await failure(transport.discoverTools(broken));
    const discover = () => transport.discoverTools({ endpoint, headers: {} });
    const batch = Promise.all(Array.from({ length: 16 }, discover));
    const overflow = failure(discover());
    expect(await batch).toHaveLength(16);
    expect(await overflow).toMatchObject({ code: "concurrency" });
    expect(error).toMatchObject({ code: "upstream" });
    expect(error.message).not.toContain("secret-token");
  });

  test("a legacy SSE request waits for its own callback and receives the correlated decision", async () => {
    let finish: (() => void) | undefined;
    const answers: object[] = [];
    const transport = createRemoteTransport(async (_url, init) => {
      const message = JSONRPCMessageSchema.parse(JSON.parse(z.string().parse(init.body)));
      if (!("method" in message)) {
        answers.push(message);
        finish?.();
        return new Response(null, { status: 202 });
      }
      if (!("id" in message)) return new Response(null, { status: 202 });
      const reply = (result: JsonValue) => ({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize")
        return Response.json(
          reply({
            protocolVersion: "2025-11-25",
            capabilities: { tools: {} },
            serverInfo: { name: "test", version: "1" },
          }),
        );
      if (message.method === "tools/list")
        return Response.json(
          reply({
            tools: [{ name: "search", annotations: { readOnlyHint: true }, inputSchema: schema }],
          }),
        );
      return new Response(
        new ReadableStream({
          start(controller) {
            const send = (event: JsonValue) =>
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
            finish = () => {
              send(reply({ content: [{ type: "text", text: "cancelled" }] }));
              controller.close();
            };
            send({
              jsonrpc: "2.0",
              id: "upstream-id",
              method: "elicitation/create",
              params: {
                message: "Allow this query?",
                requestedSchema: { type: "object", properties: {} },
              },
            });
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    });
    const result = await transport.callTool({
      endpoint,
      headers: {},
      tool: "search",
      arguments: { query: "hello" },
      elicit: async (form) => ({
        action: form.message === "Allow this query?" ? "cancel" : "decline",
      }),
    });
    expect(result).toMatchObject({ content: [{ text: "cancelled" }] });
    expect(answers).toEqual([{ jsonrpc: "2.0", id: "upstream-id", result: { action: "cancel" } }]);
  });

  test.each([false, true])(
    "cleanup reports both failures without replacing the outcome (denied: %s)",
    async (denied) => {
      const { transport } = upstream({ session: true });
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      const close = spyOn(Client.prototype, "close").mockRejectedValue(new Error("secret-close"));
      try {
        const denial = new Error("local denial");
        const result = transport.callTool({
          endpoint,
          headers: {},
          tool: "search",
          arguments: { query: "hello" },
          beforeDispatch: async () => {
            if (denied) throw denial;
          },
        });
        if (denied) expect(await failure(result)).toBe(denial);
        else expect(await result).toMatchObject({ content: [{ text: "safe result" }] });
        expect(warn.mock.calls).toEqual([
          ["Managed MCP session termination failed."],
          ["Managed MCP client close failed."],
        ]);
      } finally {
        close.mockRestore();
        warn.mockRestore();
      }
    },
  );

  test.each([false, true])("reads through JSON or request-scoped SSE (%s)", async (sse) => {
    const { transport, calls } = upstream({ sse });
    expect(
      await transport.callTool({
        endpoint,
        headers: {},
        tool: "search",
        arguments: { query: "hello" },
      }),
    ).toMatchObject({ content: [{ text: "safe result" }] });
    expect(calls.filter((call) => call.method === "tools/call")).toEqual([
      expect.objectContaining({ params: { name: "search", arguments: { query: "hello" } } }),
    ]);
  });

  test("invalid arguments never dispatch a tool", async () => {
    const { transport, calls } = upstream();
    expect(
      await failure(
        transport.callTool({ endpoint, headers: {}, tool: "search", arguments: { query: 42 } }),
      ),
    ).toMatchObject({ code: "arguments" });
    expect(calls.filter((call) => call.method === "tools/call")).toHaveLength(0);
  });

  test("schema drift never dispatches a tool", async () => {
    const { transport, calls } = upstream();
    expect(
      await failure(
        transport.callTool({
          endpoint,
          headers: {},
          tool: "search",
          arguments: { query: "hello" },
          expectedInputSchema: { type: "object" },
        }),
      ),
    ).toMatchObject({ code: "schema_changed" });
    expect(calls.filter((call) => call.method === "tools/call")).toHaveLength(0);
  });

  test("revocation after discovery prevents dispatch", async () => {
    const { transport, calls } = upstream();
    expect(
      await failure(
        transport.callTool({
          endpoint,
          headers: {},
          tool: "search",
          arguments: { query: "hello" },
          beforeDispatch: async () => {
            throw new Error("No longer authorized.");
          },
        }),
      ),
    ).toMatchObject({ message: "No longer authorized." });
    expect(calls.filter((call) => call.method === "tools/list")).toHaveLength(1);
    expect(calls.filter((call) => call.method === "tools/call")).toHaveLength(0);
  });

  test.each(["hidden", "write", "execute"])("%s tools never dispatch", async (tool) => {
    const { transport, calls } = upstream({
      tools: [
        { name: "write", inputSchema: schema },
        { name: "execute", annotations: { readOnlyHint: true }, inputSchema: schema },
      ],
    });
    expect(
      await failure(
        transport.callTool({ endpoint, headers: {}, tool, arguments: { query: "hello" } }),
      ),
    ).toMatchObject({ code: "read_only" });
    expect(calls.filter((call) => call.method === "tools/call")).toHaveLength(0);
  });

  test("repeated cursors stop discovery after two pages", async () => {
    const { transport, calls } = upstream({ tools: [], nextCursor: "repeat" });
    expect(await failure(transport.discoverTools({ endpoint, headers: {} }))).toMatchObject({
      code: "pagination",
    });
    expect(calls.filter((call) => call.method === "tools/list")).toHaveLength(2);
  });

  test("upstream errors never expose credentials", async () => {
    const { transport } = upstream({ fail: true });
    expect(await failure(transport.discoverTools({ endpoint, headers: {} }))).toMatchObject({
      message: "Managed MCP request failed (upstream).",
    });
  });
});

describe("managed egress", () => {
  test.each([
    "http://example.com/mcp",
    "https://user:secret@example.com/mcp",
    "https://example.com/mcp#fragment",
  ])("rejects unsafe endpoints: %s", (url) => {
    expect(() => validateEndpoint(url)).toThrow();
  });

  test.each([
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "168.63.129.16",
    "100.100.100.200",
    "0.0.0.0",
    "198.18.0.1",
    "192.0.0.1",
    "224.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
  ])("blocks non-public destinations: %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  test("accepts a public IPv4 destination", () => {
    expect(isPublicAddress("8.8.8.8")).toBe(true);
  });

  test("a private literal cannot be fetched", async () => {
    expect(await failure(safeFetch("https://127.0.0.1/mcp", {}))).toMatchObject({
      code: "destination",
    });
  });

  test("caller-controlled routing headers cannot be sent", async () => {
    expect(await failure(safeFetch(endpoint, { headers: { host: "localhost" } }))).toMatchObject({
      code: "header",
    });
  });
});

test("provider compatibility allows only reviewed reads on exact endpoints", () => {
  expect(isReadOnlyTool("https://mcp.exa.ai/mcp", { name: "web_search_exa" })).toBe(true);
  expect(isReadOnlyTool("https://mcp.exa.ai/mcp", { name: "web_fetch_exa" })).toBe(true);
  expect(
    isReadOnlyTool(endpoint, { name: "web_fetch_exa", annotations: { readOnlyHint: true } }),
  ).toBe(false);
  expect(
    isReadOnlyTool("https://mcp.exa.ai/mcp", {
      name: "web_fetch_exa",
      annotations: { destructiveHint: true },
    }),
  ).toBe(false);
  expect(isReadOnlyTool("https://mcp.exa.ai/mcp", { name: "deep_researcher_start" })).toBe(false);
  expect(
    isReadOnlyTool("https://sheetsmcp.googleapis.com/mcp/v1", { name: "sheets.get_values" }),
  ).toBe(true);
  expect(
    isReadOnlyTool("https://sheetsmcp.googleapis.com/mcp/v1", {
      name: "update_values",
      annotations: { readOnlyHint: true },
    }),
  ).toBe(false);
  expect(isReadOnlyTool(endpoint, { name: "get_values" })).toBe(false);
});

test.each([
  { type: "object", $ref: "https://internal.example/schema" },
  { type: "object", properties: { query: { type: "string", pattern: "(a+)+$" } } },
])("untrusted schemas cannot run external lookups or regular expressions", (inputSchema) => {
  expect(() => validateToolArguments(inputSchema, { query: "hello" })).toThrow();
});

test("output schemas use the same bounded validator as input schemas", () => {
  expect(() =>
    boundedSchemaValidator.getValidator({
      type: "object",
      properties: { value: { type: "string", pattern: "(a+)+$" } },
    }),
  ).toThrow();
});

test("tool arguments accept an explicit draft 2020-12 schema", () => {
  const inputSchema = {
    ...schema,
    $schema: "https://json-schema.org/draft/2020-12/schema",
  };
  expect(() => validateToolArguments(inputSchema, { query: "hello" })).not.toThrow();
});
