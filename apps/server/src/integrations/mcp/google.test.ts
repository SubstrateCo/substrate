import {
  googleWorkspaceConnection,
  googleWorkspaceProducts,
} from "@substrate/contracts/mcp-connections/google";

import { ManagedMcpTransportError } from "./egress";
import { createGoogleWorkspaceAdapter } from "./google";
import { failure } from "./test-support";
import { isReadOnlyTool } from "./tool-policy";
import type { callTool, discoverTools } from "./transport";
import { expect, mock, test } from "bun:test";

const schema = { type: "object" as const, properties: {} };
const connection = googleWorkspaceConnection({
  tier: "personal",
  clientId: "client",
  secret: "secret",
  services: ["gmail", "sheets"],
});
const headers = { Authorization: "Bearer secret" };

test("write discovery requires both reviewed classification and write consent", async () => {
  const write = googleWorkspaceConnection({
    tier: "personal",
    clientId: "client",
    secret: "secret",
    services: ["gmail"],
    access: "write",
  });
  const adapter = createGoogleWorkspaceAdapter({
    discoverTools: async () => [
      { name: "send_message", inputSchema: schema, readOnly: false, reviewedWrite: true },
      { name: "reply", inputSchema: schema, readOnly: false },
      { name: "unexpected", inputSchema: schema, readOnly: false, reviewedWrite: true },
    ],
    callTool: async () => ({ content: [] }),
  });
  expect(await adapter.discoverGoogleWorkspaceTools({ connection, headers })).toEqual([]);
  expect(
    (await adapter.discoverGoogleWorkspaceTools({ connection: write, headers })).map((t) => t.name),
  ).toEqual(["gmail.send_message"]);
});

function fixture() {
  const discover = mock(async ({ endpoint }: Parameters<typeof discoverTools>[0]) =>
    (endpoint === googleWorkspaceProducts.gmail.endpoint
      ? ["get_message", "send_message", "drive.search_files", "new_tool"]
      : ["sheets.get_values", "update_values"]
    ).map((name) => ({ name, inputSchema: schema, readOnly: true })),
  );
  const call = mock(async (_input: Parameters<typeof callTool>[0]) => ({ content: [] }));
  return {
    discoverTools: discover,
    callTool: call,
    ...createGoogleWorkspaceAdapter({ discoverTools: discover, callTool: call }),
  };
}

test("catalog namespaces reviewed reads and sends one grant only to selected service endpoints", async () => {
  const f = fixture();
  expect(await f.discoverGoogleWorkspaceTools({ connection, headers })).toEqual([
    { name: "gmail.get_message", inputSchema: schema, readOnly: true },
    { name: "sheets.get_values", inputSchema: schema, readOnly: true },
  ]);
  expect(f.discoverTools.mock.calls.map(([input]) => input)).toEqual([
    { endpoint: googleWorkspaceProducts.gmail.endpoint, headers, googleWorkspace: true },
    { endpoint: googleWorkspaceProducts.sheets.endpoint, headers, googleWorkspace: true },
  ]);
});

test("a Google catalog uses at most four transport slots and visits every product", async () => {
  const selected = googleWorkspaceConnection({
    tier: "personal",
    clientId: "client",
    secret: "secret",
    services: ["gmail", "drive", "sheets", "docs", "slides"],
  });
  let active = 0;
  let peak = 0;
  const endpoints = new Set<string>();
  const adapter = createGoogleWorkspaceAdapter({
    discoverTools: async ({ endpoint }) => {
      endpoints.add(endpoint);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return [];
    },
    callTool: async () => ({ content: [] }),
  });
  await adapter.discoverGoogleWorkspaceTools({ connection: selected, headers });
  expect(peak).toBe(4);
  expect(endpoints.size).toBe(5);
});

test("Google discovery preserves managed failures and hides unexpected provider details", async () => {
  for (const error of [new ManagedMcpTransportError("timeout"), new Error("Bearer secret")]) {
    const adapter = createGoogleWorkspaceAdapter({
      discoverTools: async () => {
        throw error;
      },
      callTool: async () => ({ content: [] }),
    });
    const result = await failure(adapter.discoverGoogleWorkspaceTools({ connection, headers }));
    expect(result.message).toBe(
      error instanceof ManagedMcpTransportError
        ? error.message
        : "Managed MCP request failed (upstream).",
    );
  }
});

test("calls resolve the remote name on its approved product and preserve dispatch authorization", async () => {
  const f = fixture();
  const beforeDispatch = async () => {};
  await f.callGoogleWorkspaceTool({
    connection,
    headers,
    tool: "sheets.get_values",
    arguments: {},
    expectedInputSchema: schema,
    beforeDispatch,
  });
  expect(f.callTool).toHaveBeenCalledWith({
    endpoint: googleWorkspaceProducts.sheets.endpoint,
    googleWorkspace: true,
    headers,
    tool: "sheets.get_values",
    arguments: {},
    expectedInputSchema: schema,
    beforeDispatch,
  });
});

test("unselected services, writes, and schema changes cannot dispatch", async () => {
  const f = fixture();
  for (const tool of ["drive.search_files", "gmail.send_message", "sheets.new_tool"]) {
    expect(
      await failure(f.callGoogleWorkspaceTool({ connection, headers, tool, arguments: {} })),
    ).toMatchObject({ name: "ManagedMcpTransportError" });
  }
  expect(
    await failure(
      f.callGoogleWorkspaceTool({
        connection,
        headers,
        tool: "gmail.get_message",
        arguments: {},
        expectedInputSchema: { type: "object", required: ["id"] },
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("schema_changed") });
  expect(f.callTool).not.toHaveBeenCalled();
});

test("Google classification rejects writes and unknown tools even with read-only hints", () => {
  for (const product of Object.values(googleWorkspaceProducts)) {
    expect(
      isReadOnlyTool(product.endpoint, {
        name: product.tools[0]!,
        annotations: { readOnlyHint: true },
      }),
    ).toBe(true);
    expect(
      isReadOnlyTool(product.endpoint, {
        name: "new_read_tool",
        annotations: { readOnlyHint: true },
      }),
    ).toBe(false);
    expect(
      isReadOnlyTool(product.endpoint, {
        name: product.tools[0]!,
        annotations: { destructiveHint: true },
      }),
    ).toBe(false);
  }
});
