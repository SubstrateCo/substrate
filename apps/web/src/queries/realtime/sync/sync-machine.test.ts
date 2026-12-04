import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient } from "@tanstack/react-query";

import { realtimeSyncMachine } from "./sync-machine";
import { testRealtimeCache } from "../test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("background outcomes cannot end a sync in progress; only its own result can", () => {
  expect(realtimeSyncMachine.next("syncing", "reconciled")).toBeNull();
  expect(realtimeSyncMachine.next("syncing", "failed")).toBeNull();
  expect(realtimeSyncMachine.next("syncing", "synced")).toBe("live");
  expect(realtimeSyncMachine.next("syncing", "syncFailed")).toBe("degraded");
});

test("a sync result without a sync in progress changes nothing", () => {
  for (const state of ["idle", "live", "degraded", "revoked"] as const) {
    expect(realtimeSyncMachine.next(state, "synced")).toBeNull();
    expect(realtimeSyncMachine.next(state, "syncFailed")).toBeNull();
  }
});

test("a revoked cache recovers only through a new ready", () => {
  expect(realtimeSyncMachine.next("revoked", "reconciled")).toBeNull();
  expect(realtimeSyncMachine.next("revoked", "failed")).toBeNull();
  expect(realtimeSyncMachine.next("revoked", "ready")).toBe("syncing");
});

test("revocation reports stale health until a later ready syncs again", async () => {
  const client = new QueryClient();
  const health: string[] = [];
  const cache = testRealtimeCache(client, { onHealth: (value) => health.push(value) });
  try {
    await cache.forbidden();
    expect(health).toEqual(["stale"]);
    await cache.receive({ version: 1, type: "ready" });
    expect(health).toEqual(["stale", "syncing", "fresh"]);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("a failed access recheck during a sync leaves health syncing until the sync ends", async () => {
  const client = new QueryClient();
  const health: string[] = [];
  const route = Promise.withResolvers<void>();
  let routes = 0;
  const cache = testRealtimeCache(client, {
    onHealth: (value) => health.push(value),
    revalidate: async () => {
      if (++routes > 1) return;
      await route.promise;
      throw new Error("route load failed");
    },
  });
  try {
    const rechecked = cache
      .receive({
        version: 1,
        type: "change",
        domain: "access",
        organizationId: "org",
        id: crypto.randomUUID(),
      })
      .catch((error: Error) => error.message);
    await advanceTimersAsync(0);
    expect(routes).toBe(1);
    const ready = cache.receive({ version: 1, type: "ready" });
    route.resolve();
    expect(await rechecked).toBe("route load failed");
    expect(health).toEqual(["syncing"]);
    await ready;
    expect(health).toEqual(["syncing", "fresh"]);
  } finally {
    route.resolve();
    cache.dispose();
    client.clear();
  }
});
