import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagePageCache } from "../../context/links";
import { queryKeys } from "../../keys";
import { testChange, testRealtimeCache } from "../test-support";
import { createOptimisticHolds } from "./optimistic-holds";
import { createRefresh, everything, type RefreshOptions } from "./refresh";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";
import { Effect } from "effect";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test.each(["before flush", "during flush", "older read", "immediate reopen", "completed"] as const)(
  "a move survives a history refetch: %s",
  async (timing) => {
    const client = new QueryClient();
    const cache = testRealtimeCache(client, { batchMs: 5 });
    const first = Promise.withResolvers<string[]>();
    let reads = 0;
    const read = async (signal: AbortSignal) => {
      signal.throwIfAborted();
      return ++reads === 1 ? first.promise : [];
    };
    const options = {
      queryKey: queryKeys.messages("org", "source"),
      staleTime: Infinity,
      initialData: ["moved"],
      queryFn: ({ signal }: { signal: AbortSignal }) => read(signal),
    };
    const observer = new QueryObserver(client, options);
    let stop = observer.subscribe(() => {});
    try {
      const move = () =>
        cache.receive(
          testChange({ domain: "messaging", scope: "messages", conversationId: "source" }),
        );
      if (timing !== "older read") await move();
      void observer.refetch();
      if (timing === "older read") await move();
      if (timing !== "before flush") await advanceTimersAsync(10);
      if (timing === "completed") {
        first.resolve([]);
        await advanceTimersAsync(0);
      }
      stop();
      if (timing !== "immediate reopen") await advanceTimersAsync(10);
      expect(reads).toBe(1);
      const reopened = new QueryObserver(client, options);
      stop = reopened.subscribe(() => {});
      first.resolve(["moved"]);
      await advanceTimersAsync(10);
      expect(reopened.getCurrentResult().data).toEqual([]);
      expect(reads).toBe(timing === "completed" ? 1 : 2);
    } finally {
      first.resolve([]);
      stop();
      cache.dispose();
      client.clear();
    }
  },
);

test("a task change without a pending optimistic write reads each cached page's links once", async () => {
  const client = new QueryClient();
  const linked = queryKeys.messagePage("org", "conversation", ["linked"]);
  const pages = [
    linked,
    queryKeys.messagePage("org", "conversation", ["other"]),
    queryKeys.messagePage("org", "elsewhere", ["other"]),
  ];
  client.setQueryData(linked, [{ links: [{ entityId: "task", location: "project" }] }]);
  for (const key of pages.slice(1))
    client.setQueryData(key, [{ links: [{ entityId: "unrelated", location: "project" }] }]);
  const shows = vi.spyOn(messagePageCache, "shows");
  const cache = testRealtimeCache(client);
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "tasks",
      projectId: "project",
      taskIds: ["task"],
    });
    await advanceTimersAsync(100);
    expect(pages.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([
      true,
      false,
      false,
    ]);
    expect(shows).toHaveBeenCalledTimes(pages.length);
  } finally {
    shows.mockRestore();
    cache.dispose();
    client.clear();
  }
});

/** Counts full passes over the query cache. */
function countScans(client: QueryClient) {
  const cache = client.getQueryCache();
  const getAll = cache.getAll.bind(cache);
  let scans = 0;
  cache.getAll = () => {
    scans++;
    return getAll();
  };
  return () => scans;
}

const taskChange = () =>
  testChange({
    domain: "tasks",
    projectId: "project",
    taskIds: ["task"],
  });

test("a burst of 20 realtime targets refreshes active matches in at most four cache passes", async () => {
  const client = new QueryClient();
  const targets = Array.from({ length: 20 }, (_, i) => ({
    queryKey: ["project", i],
    refetchType: i % 2 ? ("none" as const) : undefined,
  }));
  const reads: number[] = [];
  const observers = Array.from(
    { length: 21 },
    (_, i) =>
      new QueryObserver(client, {
        queryKey: ["project", i],
        initialData: "old",
        staleTime: Infinity,
        queryFn: async () => {
          reads.push(i);
          return "new";
        },
      }),
  );
  const stops = observers.map((observer) => observer.subscribe(() => {}));
  const refresh = createRefresh({
    queryClient: client,
    userId: "user",
    fetchStarts: new WeakMap(),
    holds: createOptimisticHolds(client),
    tick: () => 0,
  });
  const scans = countScans(client);
  try {
    await refresh(targets, { cancelled: () => false, detach: () => {} });
    expect(reads.sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
    for (const [i, observer] of observers.entries()) {
      expect(observer.getCurrentResult().data).toBe(i < 20 && i % 2 === 0 ? "new" : "old");
      expect(observer.getCurrentResult().isStale).toBe(i % 2 === 1);
    }
    expect(scans()).toBeLessThanOrEqual(4);
  } finally {
    for (const stop of stops) stop();
    client.clear();
  }
});

async function changeDuringWrite(optimistic: boolean) {
  const client = new QueryClient();
  const projectKey = queryKeys.project("org", "project");
  for (let i = 0; i < 20; i++) client.setQueryData(queryKeys.messages("org", `c${i}`), []);
  let reads = 0;
  const server = { title: "old" };
  const read = async () => {
    reads++;
    return { ...server };
  };
  const observer = new QueryObserver(client, {
    queryKey: projectKey,
    initialData: { title: "old" },
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const scans = countScans(client);
  try {
    const write = new MutationObserver(client, {
      meta: optimistic ? { optimistic: [projectKey] } : undefined,
      mutationFn: async () => {
        await commit.promise;
        server.title = "new";
      },
      onSuccess: () => client.invalidateQueries({ queryKey: projectKey, exact: true }),
    }).mutate();
    client.setQueryData(projectKey, { title: "new" });
    await cache.receive(taskChange());
    await advanceTimersAsync(25);
    const shownDuringWrite = observer.getCurrentResult().data?.title;
    commit.resolve();
    await write;
    await advanceTimersAsync(25);
    return {
      scans: scans(),
      reads,
      shownDuringWrite,
      shown: observer.getCurrentResult().data?.title,
    };
  } finally {
    commit.resolve();
    cache.dispose();
    unsubscribe();
    client.clear();
  }
}

test("a change held by an optimistic write keeps its value and scans the cache no more than an unheld change", async () => {
  const unheld = await changeDuringWrite(false);
  const held = await changeDuringWrite(true);
  expect(held.shownDuringWrite).toBe("new");
  expect(held.shown).toBe("new");
  expect(held.reads).toBe(1);
  expect(unheld.reads).toBe(2);
  expect(held.scans).toBeLessThanOrEqual(unheld.scans);
});

async function refreshEverything(inflightReads: NonNullable<RefreshOptions["inflightReads"]>) {
  const client = new QueryClient();
  for (let i = 0; i < 20; i++) client.setQueryData(["cached", i], i);
  const responses: PromiseWithResolvers<number>[] = [];
  let reads = 0;
  const read = () => {
    reads++;
    const response = Promise.withResolvers<number>();
    responses.push(response);
    return response.promise;
  };
  const unsubscribe = [0, 1].map((i) =>
    new QueryObserver(client, {
      queryKey: ["mounted", i],
      initialData: 0,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {}),
  );
  for (const query of client.getQueryCache().findAll({ queryKey: ["mounted"] })) void query.fetch();
  const refresh = createRefresh({
    queryClient: client,
    userId: "user",
    fetchStarts: new WeakMap(),
    holds: createOptimisticHolds(client),
    tick: () => 0,
  });
  const detached: Promise<unknown>[] = [];
  const scans = countScans(client);
  let settled = false;
  const refreshing = refresh(
    [everything],
    {
      cancelled: () => false,
      detach: (work) => detached.push(Effect.runPromise(work)),
    },
    { inflightReads },
  ).then(() => {
    settled = true;
  });
  await advanceTimersAsync(0);
  const settledBeforeReads = settled;
  while (responses.length) {
    for (const response of responses.splice(0)) response.resolve(1);
    await advanceTimersAsync(0);
  }
  await refreshing;
  await Promise.all(detached);
  const result = { scans: scans(), reads, settledBeforeReads };
  for (const stop of unsubscribe) stop();
  client.clear();
  return result;
}

test("detaching reads in flight reads each once more and scans the cache no more than awaiting them", async () => {
  const awaited = await refreshEverything("await");
  const detached = await refreshEverything("detach");
  expect(awaited.settledBeforeReads).toBe(false);
  expect(detached.settledBeforeReads).toBe(true);
  expect(detached.reads).toBe(4);
  expect(awaited.reads).toBe(4);
  expect(detached.scans).toBeLessThanOrEqual(awaited.scans);
});

test("repeated realtime events against unchanged cached pages reuse memoized cachedShows", async () => {
  const client = new QueryClient();
  const linked = queryKeys.messagePage("org", "conversation", ["linked"]);
  const other = queryKeys.messagePage("org", "conversation", ["other"]);
  client.setQueryData(linked, [{ links: [{ entityId: "task", location: "project" }] }]);
  client.setQueryData(other, [{ links: [{ entityId: "unrelated", location: "project" }] }]);
  const shows = vi.spyOn(messagePageCache, "shows");
  const refresh = createRefresh({
    queryClient: client,
    userId: "user",
    fetchStarts: new WeakMap(),
    holds: createOptimisticHolds(client),
    tick: () => 0,
  });
  try {
    const target = {
      queryKey: queryKeys.messagePages("org"),
      linksTo: ["task"],
    };
    await refresh([target], { cancelled: () => false, detach: () => {} });
    expect(client.getQueryState(linked)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(shows).toHaveBeenCalledTimes(2);
    await refresh([target], { cancelled: () => false, detach: () => {} });
    expect(shows).toHaveBeenCalledTimes(2);
  } finally {
    shows.mockRestore();
    client.clear();
  }
});

test("refresh honors remove and reset target modes and isolates failing deferred refetches", async () => {
  const client = new QueryClient();
  client.setQueryData(["drop-me"], "stale");
  client.setQueryData(["reset-me"], "stale");

  const inflightFail = Promise.withResolvers<string>();
  let failCalls = 0;
  const readFail = () => {
    failCalls++;
    return failCalls === 1 ? inflightFail.promise : Promise.reject(new Error("404 Not Found"));
  };
  const failObserver = new QueryObserver(client, {
    queryKey: ["fails-on-reread"],
    retry: false,
    queryFn: () => readFail(),
  });
  const stopFail = failObserver.subscribe(() => {});

  const refresh = createRefresh({
    queryClient: client,
    userId: "user",
    fetchStarts: new WeakMap(),
    holds: createOptimisticHolds(client),
    tick: () => 0,
  });

  try {
    const running = refresh(
      [
        { queryKey: ["drop-me"], mode: "remove" },
        { queryKey: ["reset-me"], mode: "reset" },
        { queryKey: ["fails-on-reread"] },
      ],
      { cancelled: () => false, detach: () => {} },
    );
    expect(client.getQueryState(["drop-me"])).toBeUndefined();
    expect(client.getQueryData(["reset-me"])).toBeUndefined();

    inflightFail.resolve("first");
    await running;

    expect(failCalls).toBe(2);
  } finally {
    stopFail();
    client.clear();
  }
});
