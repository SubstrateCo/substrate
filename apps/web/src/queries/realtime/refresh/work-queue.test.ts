import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { coveredReady, testChange, testRealtimeCache } from "../test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const change = (domain: Parameters<typeof testChange>[0]["domain"]) => testChange({ domain });

test.each(["reject", "resolve"] as const)(
  "route work survives an overlapping read: %s",
  async (outcome) => {
    const client = new QueryClient();
    const agents = slowAgents(client);
    const revalidate = vi.fn(async () => {});
    const cache = testRealtimeCache(client, { batchMs: 5, revalidate });
    try {
      agents.start();
      await cache.receive(change("agents"));
      await cache.receive(change("profile"));
      await advanceTimersAsync(25);
      expect(revalidate).not.toHaveBeenCalled();
      if (outcome === "reject") agents.first.reject(new Error("offline"));
      else agents.first.resolve([]);
      await advanceTimersAsync(25);
      expect(revalidate).toHaveBeenCalledTimes(1);
      expect(revalidate).toHaveBeenCalledWith(true);
    } finally {
      cache.dispose();
      agents.unsubscribe();
      client.clear();
    }
  },
);

/** An observed account query whose first read after `start` never settles unless resolved. */
function slowAgents(client: QueryClient) {
  const first = Promise.withResolvers<string[]>();
  let reads = 0;
  const read = async () => (++reads === 1 ? first.promise : ["after change"]);
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.agents("user"),
    initialData: ["before change"],
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  return {
    first,
    reads: () => reads,
    start: () => void observer.refetch(),
    data: () => observer.getCurrentResult().data,
    unsubscribe,
  };
}

test("an access change completes its follow-up while a batched refresh waits on a read that does not settle", async () => {
  const client = new QueryClient();
  const agents = slowAgents(client);
  let sessionReads = 0;
  const readSession = async () => {
    sessionReads++;
    return { user: "user" };
  };
  const session = new QueryObserver(client, {
    queryKey: queryKeys.session,
    initialData: { user: "user" },
    staleTime: Infinity,
    queryFn: () => readSession(),
  });
  const stopSession = session.subscribe(() => {});
  const routes: (boolean | undefined)[] = [];
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async (refreshSession) => {
      routes.push(refreshSession);
    },
  });
  try {
    agents.start();
    await cache.receive(change("agents"));
    await advanceTimersAsync(25);
    let rechecked = false;
    void cache.receive(change("access")).then(() => {
      rechecked = true;
    });
    await advanceTimersAsync(25);
    expect(sessionReads).toBe(1);
    expect(routes).toEqual([true]);
    expect(rechecked).toBe(true);
  } finally {
    agents.first.resolve([]);
    cache.dispose();
    agents.unsubscribe();
    stopSession();
    client.clear();
  }
});

test("a later ready reports fresh while a batched refresh waits on a read that does not settle, and the read is still repeated", async () => {
  const client = new QueryClient();
  const agents = slowAgents(client);
  const health: string[] = [];
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    onHealth: (value) => health.push(value),
  });
  try {
    await cache.receive(coveredReady());
    agents.start();
    await cache.receive(change("agents"));
    await advanceTimersAsync(25);
    let synced = false;
    void cache.receive({ version: 1, type: "ready" }).then(() => {
      synced = true;
    });
    await advanceTimersAsync(25);
    expect(synced).toBe(true);
    expect(health).toEqual(["syncing", "fresh", "syncing", "fresh"]);
    agents.first.resolve(["before change"]);
    await advanceTimersAsync(25);
    expect(agents.reads()).toBe(2);
    expect(agents.data()).toEqual(["after change"]);
  } finally {
    agents.first.resolve([]);
    cache.dispose();
    agents.unsubscribe();
    client.clear();
  }
});

test("revocation also stops the repeat read that a resync left waiting on an earlier read", async () => {
  const client = new QueryClient();
  const key = ["desktop", "release"];
  const first = Promise.withResolvers<string>();
  let reads = 0;
  const read = async () => (++reads === 1 ? first.promise : "after");
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: "before",
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(coveredReady());
    void observer.refetch();
    await cache.receive({ version: 1, type: "ready" });
    await cache.forbidden();
    first.resolve("before");
    await advanceTimersAsync(25);
    expect(reads).toBe(1);
  } finally {
    first.resolve("before");
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

/** A cache whose first route revalidation, from an access recheck, waits for `route`. */
async function blockedBehindAccess(client: QueryClient) {
  const route = Promise.withResolvers<void>();
  const calls: (boolean | undefined)[] = [];
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async (refreshSession) => {
      calls.push(refreshSession);
      if (calls.length === 1) await route.promise;
    },
  });
  const rechecked = cache.receive(change("access"));
  await advanceTimersAsync(25);
  expect(calls).toEqual([true]);
  return { cache, route, calls, rechecked };
}

test("lower-priority work waits for running higher work, then runs by priority", async () => {
  const client = new QueryClient();
  const { cache, route, calls, rechecked } = await blockedBehindAccess(client);
  try {
    const reconciled = [cache.reconcile(), cache.reconcile()];
    const resynced = cache.resync();
    await advanceTimersAsync(25);
    expect(calls).toEqual([true]);
    route.resolve();
    await Promise.all([...reconciled, resynced, rechecked]);
    expect(calls).toEqual([true, true, undefined]);
  } finally {
    route.resolve();
    cache.dispose();
    client.clear();
  }
});

test("revocation drops queued work, which resolves without running", async () => {
  const client = new QueryClient();
  const { cache, route, calls } = await blockedBehindAccess(client);
  try {
    const reconciled = cache.reconcile();
    const revoked = cache.forbidden();
    await reconciled;
    route.resolve();
    await revoked;
    await advanceTimersAsync(25);
    expect(calls).toEqual([true, true]);
  } finally {
    route.resolve();
    cache.dispose();
    client.clear();
  }
});

test("revocation settles a blocked resync and discards its batch even if the route later fails", async () => {
  const client = new QueryClient();
  const route = Promise.withResolvers<void>();
  let routes = 0;
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async () => {
      if (++routes === 1) await route.promise;
    },
  });
  try {
    await cache.receive(change("session"));
    let outcome = "waiting";
    const syncing = cache.resync().then(
      () => {
        outcome = "settled";
      },
      () => {
        outcome = "failed";
      },
    );
    await advanceTimersAsync(25);
    expect(routes).toBe(1);
    await cache.forbidden();
    const atRevocation = outcome;
    route.reject(new Error("old route failed"));
    await syncing;
    await advanceTimersAsync(25);
    expect(routes).toBe(2);
    expect(atRevocation).toBe("settled");
  } finally {
    route.resolve();
    cache.dispose();
    client.clear();
  }
});

test("a resync absorbs batched changes, so the route revalidates once", async () => {
  const client = new QueryClient();
  client.setQueryData(queryKeys.session, { user: "user" });
  let routes = 0;
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async () => {
      routes++;
    },
  });
  try {
    await cache.receive(change("session"));
    await cache.resync();
    await advanceTimersAsync(25);
    expect(routes).toBe(1);
    expect(client.getQueryState(queryKeys.session)?.isInvalidated).toBe(true);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("a resync that fails before its full read returns the absorbed changes to the batch", async () => {
  const client = new QueryClient();
  const key = queryKeys.agents("user");
  client.setQueryData(key, ["agent"]);
  let fail = true;
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async () => {
      if (!fail) return;
      fail = false;
      throw new Error("route load failed");
    },
  });
  try {
    await cache.receive(change("agents"));
    const outcome = await cache.resync().catch((error: Error) => error.message);
    expect(outcome).toBe("route load failed");
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    await advanceTimersAsync(25);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  } finally {
    cache.dispose();
    client.clear();
  }
});
