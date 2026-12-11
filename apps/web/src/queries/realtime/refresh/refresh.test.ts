import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagePageCache } from "../../context/links";
import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../test-support";
import { createOptimisticHolds } from "./optimistic-holds";
import { createRefresh, everything, type RefreshOptions } from "./refresh";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
  const findAll = cache.findAll.bind(cache);
  let scans = 0;
  cache.findAll = (filters) => {
    scans++;
    return findAll(filters);
  };
  return () => scans;
}

const taskChange = () =>
  ({
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain: "tasks",
    projectId: "project",
    taskIds: ["task"],
  }) satisfies RealtimeEvent;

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
      detach: (work) => detached.push(work),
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
