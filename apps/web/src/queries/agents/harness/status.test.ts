import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { harnessModelsQueryOptions } from "./models";
import { harnessStatusQueryOptions } from "./status";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("reading a connected readiness snapshot spends zero configuration synchronizations", async () => {
  let reads = 0;
  let synchronizations = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateHarness: {
        status: async () => {
          reads++;
          return { connected: true, organizationId: "org", harnesses: [] };
        },
        synchronize: async () => {
          synchronizations++;
          return { organizationId: "org" };
        },
      },
    },
  });
  const client = new QueryClient();
  try {
    const options = { ...harnessStatusQueryOptions("user", "org"), staleTime: 0 };
    await client.query(options);
    await client.query(options);
    await client.query(options);
    expect(reads).toBe(3);
    expect(synchronizations).toBe(0);
  } finally {
    client.clear();
  }
});

test("a snapshot for another workspace never enters the requested workspace's cache", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateHarness: {
        status: async () => ({
          connected: true,
          organizationId: "other",
          harnesses: [{ harness: "claude", available: true }],
        }),
        synchronize: async () => ({ organizationId: "other" }),
      },
    },
  });
  const client = new QueryClient();
  const options = harnessStatusQueryOptions("user", "org");
  try {
    await rejects(client.query(options), /Workspace changed\./);
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
  } finally {
    client.clear();
  }
});

test("native snapshot reuse does not extend CLI or authentication freshness", () => {
  const client = new QueryClient();
  const now = Date.now();
  try {
    const models = harnessModelsQueryOptions("user", "org", "claude");
    client.setQueryData(
      models.queryKey,
      {
        harness: "claude",
        status: "ready",
        models: [],
        checkedAt: now - 6 * 60_000,
      },
      { updatedAt: now },
    );
    expect(new QueryObserver(client, models).getCurrentResult().isStale).toBe(true);
    const status = harnessStatusQueryOptions("user", "org");
    client.setQueryData(
      status.queryKey,
      [
        {
          harness: "claude",
          available: true,
          docsUrl: "https://example.com",
          checkedAt: now - 61_000,
        },
      ],
      { updatedAt: now },
    );
    expect(new QueryObserver(client, status).getCurrentResult().isStale).toBe(true);
    client.setQueryData(
      models.queryKey,
      {
        harness: "claude",
        status: "ready",
        models: [],
        checkedAt: now - 4 * 60_000,
      },
      { updatedAt: now },
    );
    expect(new QueryObserver(client, models).getCurrentResult().isStale).toBe(false);
  } finally {
    client.clear();
  }
});
