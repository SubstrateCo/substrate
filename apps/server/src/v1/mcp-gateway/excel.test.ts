import {
  createExcelOAuthPreset,
  EXCEL_READ_RANGE_TOOL,
} from "@substrate/contracts/mcp-connections/excel";
import { managedMcp } from "@substrate/database";

import * as excel from "../../integrations/mcp/excel";
import * as oauth from "../../integrations/mcp/oauth";
import * as transport from "../../integrations/mcp/transport";
import { createManagedConnectionService } from "../mcp-connections/service";
import { gatewayFixture } from "./test-support";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => mock.restore());

function fixture() {
  const preset = createExcelOAuthPreset({
    tenantId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    name: "Excel",
    tier: "workspace",
  });
  const connection: Awaited<ReturnType<typeof managedMcp.resolve>> = {
    ...preset,
    oauth: preset.oauth,
    id: "excel",
    headerName: undefined,
    encryptedSecret: undefined,
    encryptedGrant: undefined,
    connected: true,
    canManage: true,
    agentIds: ["agent"],
    revision: 1,
    grantVersion: 1,
  };
  const base = gatewayFixture(connection);
  const headers = spyOn(oauth, "oauthHeaders").mockResolvedValue({
    headers: { Authorization: "Bearer graph-secret" },
    grantVersion: 1,
  });
  const mcpDiscovery = spyOn(transport, "discoverTools").mockImplementation(async () => {
    throw new Error("Graph must not reach MCP discovery");
  });
  const mcpCall = spyOn(transport, "callTool").mockImplementation(async () => {
    throw new Error("Graph must not reach MCP calls");
  });
  const graph = spyOn(excel, "callExcelTool").mockResolvedValue({
    address: "Sheet1!A1",
    rowCount: 1,
    columnCount: 1,
    values: [[42]],
  });
  const input = {
    ...base.input,
    tool: EXCEL_READ_RANGE_TOOL,
    arguments: { workbookId: "book", worksheetId: "sheet", address: "A1" },
  };
  return {
    ...base,
    connection,
    headers,
    mcpDiscovery,
    mcpCall,
    graph,
    input,
    management: createManagedConnectionService({ db: base.db, apiURL: "https://app.example.com" }),
  };
}

test("gateway Excel list, describe, and call use the reviewed adapter, never MCP", async () => {
  const f = fixture();
  expect(await f.gateway.list(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: [{ name: EXCEL_READ_RANGE_TOOL, readOnly: true }] },
  });
  expect(await f.gateway.describe(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: { name: EXCEL_READ_RANGE_TOOL, readOnly: true } },
  });
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: true,
    data: { result: { values: [[42]] } },
  });
  expect(f.graph).toHaveBeenCalledWith(
    expect.objectContaining({
      endpoint: f.connection.endpoint,
      headers: { Authorization: "Bearer graph-secret" },
      tool: EXCEL_READ_RANGE_TOOL,
      arguments: f.input.arguments,
    }),
  );
  expect(f.reserve).toHaveBeenCalledTimes(1);
  expect(f.settle).toHaveBeenCalledWith(f.db, expect.objectContaining({ outcome: "succeeded" }));
  expect(f.mcpDiscovery).not.toHaveBeenCalled();
  expect(f.mcpCall).not.toHaveBeenCalled();
});

test("gateway rejects an oversized rectangle before reservation or Graph dispatch", async () => {
  const f = fixture();
  expect(
    await f.gateway.call(f.scope, {
      ...f.input,
      arguments: { ...f.input.arguments, address: "A1:J101" },
    }),
  ).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(f.reserve).not.toHaveBeenCalled();
  expect(f.graph).not.toHaveBeenCalled();
  expect(f.mcpDiscovery).not.toHaveBeenCalled();
});

test("gateway rejects a stored Graph credential redirected to a custom endpoint before loading it", async () => {
  const f = fixture();
  f.connection.endpoint = "https://attacker.example.com/mcp";
  expect(await f.gateway.call(f.scope, f.input)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(f.headers).not.toHaveBeenCalled();
  expect(f.graph).not.toHaveBeenCalled();
  expect(f.mcpDiscovery).not.toHaveBeenCalled();
  expect(f.mcpCall).not.toHaveBeenCalled();
});

test("a failed Excel call is settled as failed without a generic MCP fallback", async () => {
  const f = fixture();
  f.graph.mockRejectedValue(new Error("provider secret"));
  const result = await f.gateway.call(f.scope, f.input);
  expect(result).toMatchObject({ success: false, error: { code: "SERVICE_UNAVAILABLE" } });
  expect(JSON.stringify(result)).not.toContain("provider secret");
  expect(f.settle).toHaveBeenCalledWith(f.db, expect.objectContaining({ outcome: "failed" }));
  expect(f.mcpCall).not.toHaveBeenCalled();
});

test("management Excel probe returns only the reviewed range tool, without MCP discovery", async () => {
  const f = fixture();
  expect(await f.management.probe(f.workspace, "excel")).toEqual({
    success: true,
    data: {
      tools: [EXCEL_READ_RANGE_TOOL],
      descriptions: { [EXCEL_READ_RANGE_TOOL]: expect.stringContaining("Excel range") },
      revision: 1,
      hasAssignedAgents: true,
    },
  });
  expect(f.mcpDiscovery).not.toHaveBeenCalled();
  expect(f.graph).not.toHaveBeenCalled();
});
