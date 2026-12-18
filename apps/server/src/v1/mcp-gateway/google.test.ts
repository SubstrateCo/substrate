import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";
import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import * as google from "../../integrations/mcp/google";
import * as oauth from "../../integrations/mcp/oauth";
import * as transport from "../../integrations/mcp/transport";
import type { DeviceScope, WorkspaceScope } from "../../shared/scope/types";
import { createManagedConnectionService } from "../mcp-connections/service";
import { createManagedGatewayService } from "./service";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => mock.restore());

function fixture() {
  // SAFETY: All repository calls used here are mocked; no database client is accessed.
  const db = {} as Database;
  // SAFETY: Dispatch only reads these fields; the repository owns authorization.
  const scope = {
    organizationId: "org",
    userId: "user",
    installationId: "installation",
  } as DeviceScope;
  // SAFETY: Management only reads these scope fields in the tested operations.
  const workspace = { organizationId: "org", userId: "user" } as WorkspaceScope;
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
  spyOn(managedMcp, "authorize").mockImplementation(async () => ({ ...connection }));
  spyOn(managedMcp, "resolve").mockImplementation(async () => ({ ...connection }));
  spyOn(managedMcp, "toolSelection").mockResolvedValue({ connection, hasAssignedAgents: true });
  const reserve = spyOn(managedMcp, "reserve").mockResolvedValue(undefined);
  spyOn(managedMcp, "settle").mockResolvedValue(undefined);
  const headers = spyOn(oauth, "oauthHeaders").mockResolvedValue({
    headers: { Authorization: "Bearer google-secret" },
    grantVersion: 1,
  });
  const generic = spyOn(transport, "discoverTools").mockRejectedValue(
    new Error("No generic discovery"),
  );
  const discover = spyOn(google, "discoverGoogleWorkspaceTools").mockResolvedValue([
    { name: "gmail.get_message", inputSchema: { type: "object", properties: {} }, readOnly: true },
    { name: "sheets.get_values", inputSchema: { type: "object", properties: {} }, readOnly: true },
  ]);
  const call = spyOn(google, "callGoogleWorkspaceTool").mockImplementation(async (input) => {
    await input.beforeDispatch?.();
    return { content: [{ type: "text", text: "read result" }] };
  });
  const input = {
    organizationId: "org",
    installationId: "installation",
    agentId: "agent",
    turnId: "turn",
    attempt: 1,
    connectionId: "google",
    requestId: "request",
    tool: "gmail.get_message",
    arguments: {},
  };
  return {
    db,
    scope,
    workspace,
    connection,
    headers,
    generic,
    discover,
    call,
    reserve,
    input,
    gateway: createManagedGatewayService({ db }),
    management: createManagedConnectionService({
      db,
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
    data: { tools: ["gmail.get_message", "sheets.get_values"] },
  });
  expect(f.call).toHaveBeenCalledWith(
    expect.objectContaining({
      connection: f.connection,
      headers: { Authorization: "Bearer google-secret" },
      tool: "gmail.get_message",
    }),
  );
  expect(f.reserve).toHaveBeenCalledTimes(1);
  expect(f.generic).not.toHaveBeenCalled();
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
