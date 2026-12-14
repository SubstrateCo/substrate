import type { HarnessCommand, McpCredentials } from "@substrate/contracts/harness-runtime";

import { runLifecycle } from "../native.ts";
import { createMcpProxy } from "./mcp-proxy.ts";
import { createSessionServers } from "./session-servers.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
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
  await runLifecycle(servers.close());
  await rejects(runLifecycle(Effect.scoped(servers.resolve(open, () => {}))), { code: "disposed" });
});

test("credentials arriving after shutdown cannot create a new proxy route", async () => {
  const requested = Promise.withResolvers<void>();
  const credentials = Promise.withResolvers<McpCredentials>();
  let started = false;
  const servers = createSessionServers(
    async () => {
      requested.resolve();
      return credentials.promise;
    },
    (source) => {
      started = true;
      return createMcpProxy(source);
    },
  );
  const pending = runLifecycle(
    servers
      .resolve(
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
        () => {},
      )
      .pipe(Effect.scoped),
  );
  try {
    await requested.promise;
    await runLifecycle(servers.close());
    credentials.resolve({ status: "ready", headers: {}, environment: {} });
    await rejects(pending, { code: "disposed" });
    expect(started).toBe(false);
  } finally {
    credentials.resolve({ status: "ready", headers: {}, environment: {} });
    await pending.catch(() => {});
    await runLifecycle(servers.close());
  }
});

test("a proxy that failed to start is started again for the next session", async () => {
  let starts = 0;
  const servers = createSessionServers(
    async () => ({ status: "ready", headers: {}, environment: {} }),
    (source) => (++starts === 1 ? Effect.die(new Error("listen failed")) : createMcpProxy(source)),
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
    await rejects(runLifecycle(Effect.scoped(servers.resolve(proxied, () => {}))), {
      message: "listen failed",
    });
    const resolved = await runLifecycle(Effect.scoped(servers.resolve(proxied, () => {})));
    expect(starts).toBe(2);
    expect(resolved).toHaveLength(1);
    const route = resolved[0]!;
    if (route.transport !== "http") throw new Error("Expected a remote HTTP route.");
    expect(route.name).toBe("Remote");
    expect(route.headers.Authorization).toMatch(/^Bearer [a-f0-9]{64}$/);
    const response = await fetch(route.url, { headers: route.headers });
    expect(response.status).toBe(404);
  } finally {
    await runLifecycle(servers.close());
  }
});
