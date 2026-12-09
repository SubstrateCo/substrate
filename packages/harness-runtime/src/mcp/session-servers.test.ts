import type { HarnessCommand, McpCredentials } from "@substrate/contracts/harness-runtime";

import { createMcpProxy, type McpProxyLease } from "./mcp-proxy.ts";
import { createSessionServers } from "./session-servers.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const open: Extract<HarnessCommand, { type: "open" }> = {
  type: "open",
  organizationId: "org-a",
  sessionId: "session-a",
  agentId: "agent-a",
  folder: "main",
  epoch: 0,
  prefix: "",
  mcpServers: [],
};

test("a closed resolver refuses new session server setup", async () => {
  const servers = createSessionServers();
  await servers.close();
  await rejects(
    servers.resolve(open, [], () => {}),
    { code: "disposed" },
  );
});

test("credentials arriving after shutdown cannot create a new proxy route", async () => {
  const requested = Promise.withResolvers<void>();
  const credentials = Promise.withResolvers<McpCredentials>();
  const servers = createSessionServers(async () => {
    requested.resolve();
    return credentials.promise;
  });
  const routes: McpProxyLease[] = [];
  const pending = servers.resolve(
    {
      ...open,
      mcpServers: [
        {
          id: "local",
          name: "Local",
          transport: "stdio",
          command: "tools",
          environment: {},
          credentials: true,
        },
        {
          id: "remote",
          name: "Remote",
          transport: "http",
          url: "https://tools.example/mcp",
          credentials: true,
        },
      ],
    },
    routes,
    () => {},
  );
  try {
    await requested.promise;
    await servers.close();
    credentials.resolve({ status: "ready", headers: {}, environment: {} });
    await rejects(pending, { code: "disposed" });
    expect(routes).toHaveLength(0);
  } finally {
    credentials.resolve({ status: "ready", headers: {}, environment: {} });
    await pending.catch(() => {});
    await servers.close();
  }
});

test("a proxy that failed to start is started again for the next session", async () => {
  let starts = 0;
  const servers = createSessionServers(
    async () => ({ status: "ready", headers: {}, environment: {} }),
    (source) =>
      ++starts === 1 ? Promise.reject(new Error("listen failed")) : createMcpProxy(source),
  );
  const proxied: Extract<HarnessCommand, { type: "open" }> = {
    ...open,
    mcpServers: [
      {
        id: "remote",
        name: "Remote",
        transport: "http",
        url: "https://tools.example/mcp",
        credentials: true,
      },
    ],
  };
  try {
    await rejects(
      servers.resolve(proxied, [], () => {}),
      { message: "listen failed" },
    );
    const routes: McpProxyLease[] = [];
    const resolved = await servers.resolve(proxied, routes, () => {});
    expect(starts).toBe(2);
    expect(routes).toHaveLength(1);
    expect(resolved).toEqual([
      {
        name: "Remote",
        transport: "http",
        url: routes[0]!.url,
        headers: { Authorization: `Bearer ${routes[0]!.token}` },
      },
    ]);
  } finally {
    await servers.close();
  }
});
