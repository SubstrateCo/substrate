import {
  type GoogleConsent,
  googleWorkspaceConnection,
} from "@substrate/contracts/mcp-connections/google";
import { managedMcp } from "@substrate/database";

import * as google from "../../integrations/mcp/google";
import * as oauth from "../../integrations/mcp/oauth";
import * as transport from "../../integrations/mcp/transport";
import { createManagedConnectionService } from "../mcp-connections/service";
import { gatewayFixture } from "./test-support";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => mock.restore());

function fixture() {
  const preset = googleWorkspaceConnection({
    tier: "workspace",
    clientId: "client",
    secret: "secret",
    services: ["gmail", "sheets"],
  });
  const connection: Awaited<ReturnType<typeof managedMcp.resolve>> = {
    ...preset,
    oauth: preset.oauth,
    id: "google",
    headerName: undefined,
    encryptedSecret: undefined,
    encryptedGrant: undefined,
    connected: true,
    canManage: true,
    agentIds: ["agent"],
    revision: 1,
    grantVersion: 1,
    tools: ["gmail.get_message", "sheets.get_values"],
  };
  const base = gatewayFixture(connection);
  const headers = spyOn(oauth, "oauthHeaders").mockResolvedValue({
    headers: { Authorization: "Bearer google-secret" },
    grantVersion: 1,
  });
  const generic = spyOn(transport, "discoverTools").mockResolvedValue([
    { name: "get_message", inputSchema: { type: "object", properties: {} }, readOnly: true },
  ]);
  const discover = spyOn(google, "discoverGoogleWorkspaceTools").mockResolvedValue([
    { name: "gmail.get_message", inputSchema: { type: "object", properties: {} }, readOnly: true },
    { name: "sheets.get_values", inputSchema: { type: "object", properties: {} }, readOnly: true },
  ]);
  const call = spyOn(transport, "callTool").mockImplementation(async (input) => {
    await input.beforeDispatch?.();
    return { content: [{ type: "text", text: "read result" }] };
  });
  const input = {
    ...base.input,
    tool: "gmail.get_message",
    arguments: {},
  };
  return {
    ...base,
    connection,
    headers,
    generic,
    discover,
    call,
    input,
    management: createManagedConnectionService({
      db: base.db,
      apiURL: "https://api.example.com/base",
      mcpBrowserHandoff: {
        create: async () => ({ url: "https://api.example.com/start" }),
        start: async () => null,
        complete: async () => false,
      },
    }),
  };
}

test("Google gateway list, describe, call, and management probe share the reviewed adapter", async () => {
  const f = fixture();
  expect(await f.gateway.list(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: [{ name: "gmail.get_message" }, { name: "sheets.get_values" }] },
  });
  expect(await f.gateway.describe(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: { name: "gmail.get_message" } },
  });
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: { content: [{ text: "read result" }] } },
  });
  expect(await f.management.probe(f.workspace, "google")).toMatchObject({
    success: true,
    data: { tools: ["gmail.get_message", "sheets.get_values"], hasAssignedAgents: true },
  });
  expect(f.resolve).not.toHaveBeenCalled();
  expect(f.call).toHaveBeenCalledWith(
    expect.objectContaining({
      endpoint: "https://gmailmcp.googleapis.com/mcp/v1",
      headers: { Authorization: "Bearer google-secret" },
      tool: "get_message",
      elicit: expect.any(Function),
    }),
  );
  expect(f.reserve).toHaveBeenCalledTimes(1);
  expect(f.generic).toHaveBeenCalledTimes(1);
});

test("Google sign-in checks consent revision without loading agent assignments", async () => {
  const f = fixture();
  f.connection.googleRevision = 2;
  const consent: GoogleConsent = {
    services: ["gmail"],
    access: "read",
    revision: 2,
    confirmExpansion: false,
  };
  expect(await f.management.connect(f.workspace, "google", consent)).toMatchObject({
    success: true,
    data: { url: "https://api.example.com/start" },
  });
  f.connection.googleRevision++;
  expect(await f.management.connect(f.workspace, "google", consent)).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(f.resolve).not.toHaveBeenCalled();
});

test("lost settlement acknowledgement preserves the completed Google read", async () => {
  const f = fixture();
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  f.settle.mockRejectedValue(new Error("private database error"));
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: { content: [{ text: "read result" }] } },
  });
  expect(f.call).toHaveBeenCalledTimes(1);
  expect(f.settle.mock.calls.map(([, input]) => input.outcome)).toEqual(["succeeded"]);
  expect(warn.mock.calls).toEqual([["Managed MCP settlement unconfirmed.", "succeeded"]]);
});

test("failed settlement cannot mask a revision conflict at dispatch", async () => {
  const f = fixture();
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  f.call.mockImplementation(async (input) => {
    f.connection.revision++;
    await input.beforeDispatch?.();
    throw new Error("Unexpected provider dispatch");
  });
  f.settle.mockRejectedValue(new Error("private database error"));
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(warn.mock.calls).toEqual([["Managed MCP settlement unconfirmed.", "failed"]]);
});

test("a substituted Google destination is rejected before loading or sending the grant", async () => {
  const f = fixture();
  f.connection.endpoint = "https://attacker.example/mcp";
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(f.headers).not.toHaveBeenCalled();
  expect(f.discover).not.toHaveBeenCalled();
  expect(f.call).not.toHaveBeenCalled();
});

test("the logical Google endpoint cannot reach anonymous or static-credential transport", async () => {
  const f = fixture();
  f.connection.auth = "none";
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(f.headers).not.toHaveBeenCalled();
  expect(f.generic).not.toHaveBeenCalled();
  expect(f.discover).not.toHaveBeenCalled();
  expect(f.call).not.toHaveBeenCalled();
});

test("the list supplies the exact absolute browser callback and never exposes the client secret", async () => {
  const f = fixture();
  spyOn(managedMcp, "list").mockResolvedValue({ connections: [f.connection], canPublish: true });
  const result = await f.management.list(f.workspace);
  expect(result).toMatchObject({
    success: true,
    data: {
      oauthRedirectUri: "https://api.example.com/api/v1/mcp-connections/oauth/browser-callback",
    },
  });
  if (!result.success) throw new Error("List failed");
  expect(result.data.connections[0]).not.toHaveProperty("secret");
});
