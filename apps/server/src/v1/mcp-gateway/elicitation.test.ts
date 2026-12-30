import type { JsonValue } from "@substrate/contracts/json";
import {
  googleWorkspaceConnection,
  googleWorkspaceProducts,
} from "@substrate/contracts/mcp-connections/google";
import { managedMcp } from "@substrate/database";

import * as oauth from "../../integrations/mcp/oauth";
import * as transport from "../../integrations/mcp/transport";
import { gatewayFixture } from "./test-support";
import { JSONRPCMessageSchema, type JSONRPCRequest } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { z } from "zod";

afterEach(() => mock.restore());

const prompt = {
  method: "elicitation/create",
  params: {
    mode: "form",
    message: "Share with Dana?",
    requestedSchema: {
      type: "object",
      required: ["approval_choice"],
      properties: {
        approval_choice: {
          type: "string",
          title: "Who can read?",
          enum: ["ALLOW_ONCE", "DENY_ONCE"],
          enumNames: ["Allow once", "Don't allow"],
        },
      },
    },
  },
};

const complete = { resultType: "complete", content: [{ type: "text", text: "done" }] };
const challenge = (key: string, state: string) => ({
  resultType: "input_required",
  requestState: state,
  inputRequests: { [key]: prompt },
});

function fixture(results: JsonValue[], choices: string[], write = false, qualified = false) {
  const endpoint = "https://tools.example.com/mcp";
  const connection: Awaited<ReturnType<typeof managedMcp.resolve>> = {
    id: "connection-a",
    name: "Work",
    endpoint,
    tier: "workspace" as const,
    auth: "none" as const,
    tools: ["share"],
    connected: true,
    canManage: true,
    agentIds: ["agent"],
    revision: 1,
    grantVersion: 1,
    encryptedSecret: undefined,
    encryptedGrant: undefined,
    headerName: undefined,
    oauth: undefined,
  };
  const wireName = qualified ? "gmail.send_message" : "send_message";
  if (write) {
    Object.assign(
      connection,
      googleWorkspaceConnection({
        services: ["gmail"],
        tier: "workspace",
        clientId: "client",
        secret: "secret",
        access: "write",
      }),
    );
    connection.googleAccount = {
      email: "maya@example.test",
      alias: "Work",
      access: "write",
      services: ["gmail"],
      revision: 1,
    };
    connection.tools = ["gmail.send_message"];
    spyOn(oauth, "oauthHeaders").mockResolvedValue({
      headers: { Authorization: "Bearer test-grant" },
      grantVersion: 1,
    });
  }
  const base = gatewayFixture(connection);
  const calls: JSONRPCRequest[] = [];
  const callHeaders: Headers[] = [];
  const remote = transport.createRemoteTransport(async (url, init) => {
    if (write && url !== googleWorkspaceProducts.gmail.endpoint)
      throw new Error("Wrong Google product");
    const message = JSONRPCMessageSchema.parse(JSON.parse(z.string().parse(init.body)));
    if (!("method" in message) || !("id" in message)) return new Response(null, { status: 202 });
    const reply = (result: JsonValue) => Response.json({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize")
      return reply({
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "test", version: "1" },
      });
    if (message.method === "tools/list")
      return reply({
        tools: [
          {
            name: write ? wireName : "share",
            annotations: { readOnlyHint: true },
            inputSchema: { type: "object", properties: {} },
          },
        ],
      });
    calls.push(message);
    callHeaders.push(new Headers(init.headers));
    const next = results.shift();
    if (!next) throw new Error("lost response");
    return reply(next);
  });
  spyOn(transport, "discoverTools").mockImplementation(remote.discoverTools);
  spyOn(transport, "callTool").mockImplementation(remote.callTool);
  const open = spyOn(managedMcp, "openPrompt").mockImplementation(async () => ({
    result: crypto.randomUUID(),
    hints: [],
  }));
  const answer = spyOn(managedMcp, "promptAnswer").mockImplementation(
    async () => choices.shift() ?? "cancel",
  );
  const close = mock(async () => ({ result: { changed: true }, hints: [] }));
  Object.assign(base.scope, { device: { agentWork: { closeRequest: close } } });
  const input = {
    ...base.input,
    tool: write ? "gmail.send_message" : "share",
    arguments: { target: ["one", 2] },
  };
  return {
    ...base,
    connection,
    calls,
    callHeaders,
    open,
    answer,
    close,
    input,
    run: () => base.gateway.call(base.scope, input),
  };
}

test.each([false, true])(
  "Google write binds both approvals to the assigned email and resumes the original wire name (qualified: %s)",
  async (qualified) => {
    const f = fixture(
      [challenge("consent", "opaque-state"), complete],
      ["choice-0", "choice-0"],
      true,
      qualified,
    );
    spyOn(managedMcp, "assigned").mockResolvedValue([f.connection]);
    expect(
      await f.gateway.list(f.scope, { ...f.input, connectionId: undefined, tool: undefined }),
    ).toMatchObject({
      success: true,
      data: {
        result: [
          { id: f.connection.id, googleAccount: { email: "maya@example.test", alias: "Work" } },
        ],
      },
    });
    expect(await f.run()).toMatchObject({ success: true });
    expect(f.open).toHaveBeenCalledTimes(2);
    expect(f.callHeaders).toHaveLength(2);
    for (const headers of f.callHeaders) {
      expect(headers.get("mcp-protocol-version")).toBe("2026-07-28");
      expect(headers.get("mcp-method")).toBe("tools/call");
      expect(headers.get("mcp-name")).toBe(qualified ? "gmail.send_message" : "send_message");
      expect(headers.get("authorization")).toBe("Bearer test-grant");
    }
    for (const [, input] of f.open.mock.calls) {
      expect(input.payload.detail).toContain('"email":"maya@example.test"');
      expect(input.payload.detail).toContain('"alias":"Work"');
    }
    expect(f.calls[1]?.params).toMatchObject({
      name: qualified ? "gmail.send_message" : "send_message",
      arguments: f.input.arguments,
      requestState: "opaque-state",
      inputResponses: { consent: { action: "accept", content: { approval_choice: "ALLOW_ONCE" } } },
    });
    expect(f.settle.mock.calls[0]![1].outcome).toBe("succeeded");
  },
);

test("a custom connection to the product endpoint cannot acquire Google writes", async () => {
  const f = fixture([complete], ["choice-0"], true);
  Object.assign(f.connection, {
    endpoint: googleWorkspaceProducts.gmail.endpoint,
    auth: "none",
    oauth: undefined,
    googleAccount: undefined,
    tools: ["send_message"],
  });
  expect(await f.gateway.call(f.scope, { ...f.input, tool: "send_message" })).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(f.open).not.toHaveBeenCalled();
  expect(f.calls).toHaveLength(0);
});

test("one admitted call accumulates only owner choices across opaque Google-style rounds", async () => {
  const state = ' { "binding": "x\\ny" } ';
  const f = fixture(
    [challenge("first", state), challenge("second", "next"), complete],
    ["choice-0", "choice-1"],
  );
  expect(await f.run()).toMatchObject({
    success: true,
    data: { result: { content: complete.content } },
  });
  expect(f.reserve).toHaveBeenCalledTimes(1);
  expect(f.open.mock.calls[0]![1].payload).toMatchObject({
    detail: expect.stringContaining("connection-a"),
    options: [
      { label: "Allow once" },
      { label: "Don't allow" },
      { id: "decline" },
      { id: "cancel" },
    ],
  });
  expect(JSON.stringify(f.open.mock.calls)).not.toContain("binding");
  const params = {
    name: "share",
    arguments: f.input.arguments,
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
      "io.modelcontextprotocol/clientInfo": { name: "substrate-managed-gateway", version: "1.0.0" },
    },
  };
  const first = { action: "accept", content: { approval_choice: "ALLOW_ONCE" } };
  expect(f.calls.map((call) => call.params)).toEqual([
    params,
    { ...params, requestState: state, inputResponses: { first } },
    {
      ...params,
      requestState: "next",
      inputResponses: {
        first,
        second: { action: "accept", content: { approval_choice: "DENY_ONCE" } },
      },
    },
  ]);
});

test.each(["decline", "cancel"])("forwards %s without approval content", async (action) => {
  const f = fixture(
    [challenge("approval_choice", "token"), { ...complete, isError: true }],
    [action],
  );
  await f.run();
  expect(f.calls[1]?.params).toMatchObject({ inputResponses: { approval_choice: { action } } });
  expect(f.settle.mock.calls[0]![1].outcome).toBe("failed");
});

test("grant change after owner response blocks continuation", async () => {
  const f = fixture([challenge("choice", "state"), complete], []);
  f.answer.mockImplementation(async () => {
    f.connection.grantVersion++;
    return "choice-0";
  });
  expect(await f.run()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(f.calls).toHaveLength(1);
});

test("model arguments cannot supply a decision or continuation", async () => {
  const f = fixture([complete], []);
  const forged = { requestState: "stolen", inputResponses: { choice: { action: "accept" } } };
  expect(await f.gateway.call(f.scope, { ...f.input, arguments: forged })).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(f.calls).toHaveLength(0);
});

test("a closed prompt cannot deliver an answer even after owner acceptance", async () => {
  const f = fixture([challenge("choice", "opaque"), complete], ["choice-0"]);
  f.close.mockResolvedValue({ result: { changed: false }, hints: [] });
  expect(await f.run()).toMatchObject({ success: false });
  expect(f.calls).toHaveLength(1);
});

test("repeated state cannot cause a second prompt or another replay", async () => {
  const f = fixture([challenge("choice", "opaque"), challenge("choice", "opaque")], ["choice-0"]);
  expect(await f.run()).toMatchObject({ success: false });
  expect(f.open).toHaveBeenCalledTimes(1);
  expect(f.calls).toHaveLength(2);
});

test.each(['{"opaque":"provider-state"}', "abc123"])(
  "a provider cannot embed continuation %s in the final transcript",
  async (token) => {
    const f = fixture(
      [
        challenge("choice", token),
        { ...complete, content: [{ type: "text", text: `token: ${token}` }] },
      ],
      ["choice-0"],
    );
    const result = await f.run();
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain(token);
  },
);

test("unsupported server input never reaches the owner or model", async () => {
  const f = fixture(
    [
      {
        ...challenge("choice", "private"),
        inputRequests: { choice: { method: "sampling/createMessage", params: prompt.params } },
      },
    ],
    [],
  );
  const result = await f.run();
  expect(result.success).toBe(false);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(f.open).not.toHaveBeenCalled();
  expect(f.calls).toHaveLength(1);
});

test("reviewed writes require a separate local decision and never retry an uncertain dispatch", async () => {
  const f = fixture([challenge("choice", "state")], ["choice-0", "choice-0"], true);
  expect(await f.run()).toMatchObject({
    success: false,
    error: { code: "CONFLICT", message: expect.stringContaining("Do not retry") },
  });
  expect(f.open).toHaveBeenCalledTimes(2);
  expect(f.calls).toHaveLength(2);
  expect(f.settle.mock.calls[0]![1].outcome).toBe("uncertain");
});

test("declining the local write prevents any provider call", async () => {
  const f = fixture([complete], ["decline"], true);
  expect(await f.run()).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(f.open).toHaveBeenCalledTimes(1);
  // Initial access, after OAuth, and before the owner prompt.
  expect(f.authorize).toHaveBeenCalledTimes(3);
  expect(f.calls).toHaveLength(0);
});

test("a grant change during reservation blocks the local write prompt", async () => {
  const f = fixture([complete], ["choice-0"], true);
  f.reserve.mockImplementation(async () => {
    f.connection.grantVersion++;
  });
  expect(await f.run()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(f.open).not.toHaveBeenCalled();
  expect(f.calls).toHaveLength(0);
  expect(f.settle.mock.calls[0]![1].outcome).toBe("failed");
});
