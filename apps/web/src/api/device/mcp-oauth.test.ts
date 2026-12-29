import type { DeviceEvent } from "@substrate/contracts/device-api";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { DeviceConnectionSnapshot } from "@substrate/device-client";

import { waitForDeviceMcpSignIn } from "./mcp-oauth";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function view(signIn: McpConnectionView["signIn"]): McpConnectionView {
  return {
    connection: {
      id: "server",
      name: "Server",
      transport: "http",
      url: "https://provider.example",
      auth: { type: "oauth" },
      headers: {},
      secretHeaders: [],
    },
    signIn,
    storedSecrets: [],
    agentIds: [],
    icon: null,
    updatedAt: 0,
  };
}

function fixture(read: () => Promise<McpConnectionView[]>) {
  const events = new Set<(event: DeviceEvent) => void>();
  const states = new Set<() => void>();
  let snapshot: DeviceConnectionSnapshot = { status: "connected" };
  const connection = {
    client: { mcpList: read },
    isClosed: false,
    start: () => {},
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      states.add(listener);
      return () => {
        states.delete(listener);
      };
    },
    subscribeEvents: (listener: (event: DeviceEvent) => void) => {
      events.add(listener);
      return () => {
        events.delete(listener);
      };
    },
  };
  return {
    connection,
    events,
    states,
    changed: () => {
      for (const listener of events)
        listener({ version: 1, id: "changed", type: "mcp", organizationId: "org" });
    },
    disconnect: () => {
      snapshot = { status: "disconnected" };
      for (const listener of states) listener();
    },
  };
}

test("MCP OAuth waits for the device callback and does not miss a change during its initial read", async () => {
  const entered = Promise.withResolvers<void>();
  const first = Promise.withResolvers<McpConnectionView[]>();
  let reads = 0;
  const f = fixture(async () => {
    reads++;
    if (reads === 1) {
      entered.resolve();
      return first.promise;
    }
    return [view("signed-in")];
  });
  const waiting = waitForDeviceMcpSignIn(
    f.connection,
    "org",
    "server",
    new Date(Date.now() + 60_000).toISOString(),
    new AbortController().signal,
  );
  await entered.promise;
  f.changed();
  first.resolve([view("signed-out")]);
  await waiting;
  expect(reads).toBe(2);
  expect(f.events.size).toBe(0);
  expect(f.states.size).toBe(0);
});

test("MCP OAuth sign-out and cancellation release all callback subscriptions", async () => {
  for (const reason of ["sign-out", "cancel"]) {
    const f = fixture(async () => [view("signed-out")]);
    const abort = new AbortController();
    const waiting = waitForDeviceMcpSignIn(
      f.connection,
      "org",
      "server",
      new Date(Date.now() + 60_000).toISOString(),
      abort.signal,
    );
    const rejected = rejects(waiting);
    if (reason === "sign-out") f.disconnect();
    else abort.abort();
    await rejected;
    expect(f.events.size).toBe(0);
    expect(f.states.size).toBe(0);
  }
});
