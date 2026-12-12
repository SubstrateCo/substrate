import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { taskUpdateOptions } from "../../tasks/mutations";
import { testRealtimeCache } from "../test-support";
import { createOptimisticHolds } from "./optimistic-holds";
import type { mutateTasks } from "@/api/tasks/requests";
import { afterEach, beforeEach, expect, spyOn, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Written = Awaited<ReturnType<typeof mutateTasks>>;

const projectKey = queryKeys.project("org", "project");

test("one cache event checks 500 held refreshes against at most one mutation snapshot", async () => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  const holds = createOptimisticHolds(client);
  const commit = Promise.withResolvers<void>();
  const write = new MutationObserver(client, {
    meta: { optimistic: [projectKey] },
    mutationFn: () => commit.promise,
  }).mutate();
  await advanceTimersAsync(0);
  const [holding] = holds.holders().values();
  const snapshots = spyOn(cache, "getAll");
  try {
    let released = 0;
    const waits = Array.from({ length: 500 }, () =>
      holds.released(holding!).then(() => {
        released++;
      }),
    );
    const registrationReads = snapshots.mock.calls.length;
    snapshots.mockClear();
    cache.build(client, {});
    await Promise.resolve();
    expect(released).toBe(0);
    const eventReads = snapshots.mock.calls.length;
    cache.remove(holding![0]!);
    await Promise.all(waits);
    expect(released).toBe(waits.length);
    expect(eventReads).toBeLessThanOrEqual(1);
    expect(registrationReads).toBeLessThanOrEqual(1);
  } finally {
    snapshots.mockRestore();
    holds.releaseAll();
    commit.resolve();
    await write;
    client.clear();
  }
});

const project = (title: string) => ({ tasks: [{ entityId: "task", title }], links: [] });

function change(domain: Extract<RealtimeEvent, { type: "change" }>["domain"]) {
  return {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain,
  } as const;
}

const taskChange = () => ({ ...change("tasks"), projectId: "project", taskIds: ["other"] });

function observedProject(client: QueryClient, server: { title: string }) {
  let reads = 0;
  const read = async () => {
    reads++;
    return project(server.title);
  };
  const observer = new QueryObserver(client, {
    queryKey: projectKey,
    initialData: project("old"),
    staleTime: Infinity,
    networkMode: "always",
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  return {
    reads: () => reads,
    title: () => observer.getCurrentResult().data?.tasks[0]?.title,
    unsubscribe,
  };
}

test("a task change during an optimistic task update keeps the optimistic title and reads the project once after it", async () => {
  const client = new QueryClient();
  const server = { title: "old" };
  const view = observedProject(client, server);
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    const update = new MutationObserver(client, {
      ...taskUpdateOptions(client, "org", "project"),
      mutationFn: async () => {
        await commit.promise;
        server.title = "new";
        // SAFETY: the update's settle step reads no result fields.
        return {} as Written;
      },
    }).mutate({ taskEntityId: "task", title: "new" });
    await advanceTimersAsync(0);
    expect(view.title()).toBe("new");
    await cache.receive(taskChange());
    await advanceTimersAsync(25);
    expect(view.title()).toBe("new");
    expect(view.reads()).toBe(0);
    commit.resolve();
    await update;
    await advanceTimersAsync(25);
    expect(view.title()).toBe("new");
    expect(view.reads()).toBe(1);
  } finally {
    commit.resolve();
    cache.dispose();
    view.unsubscribe();
    client.clear();
  }
});

test("a reconciliation completes during an optimistic write and reads the held query after the write settles", async () => {
  const client = new QueryClient();
  const server = { title: "old" };
  const view = observedProject(client, server);
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client);
  try {
    const write = new MutationObserver(client, {
      meta: { optimistic: [projectKey] },
      mutationFn: async () => {
        await commit.promise;
        server.title = "new";
      },
    }).mutate();
    client.setQueryData(projectKey, project("new"));
    await advanceTimersAsync(0);
    await cache.reconcile();
    expect(view.title()).toBe("new");
    expect(view.reads()).toBe(0);
    commit.resolve();
    await write;
    await advanceTimersAsync(25);
    expect(view.reads()).toBe(1);
    expect(view.title()).toBe("new");
  } finally {
    commit.resolve();
    cache.dispose();
    view.unsubscribe();
    client.clear();
  }
});

test("a paused optimistic write holds nothing, so the change is read at once", async () => {
  const client = new QueryClient();
  const server = { title: "old" };
  const view = observedProject(client, server);
  const cache = testRealtimeCache(client, { batchMs: 5 });
  onlineManager.setOnline(false);
  try {
    void new MutationObserver(client, {
      meta: { optimistic: [projectKey] },
      mutationFn: async () => {},
    }).mutate();
    await advanceTimersAsync(0);
    expect(client.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);
    server.title = "remote";
    await cache.receive(taskChange());
    await advanceTimersAsync(25);
    expect(view.reads()).toBe(1);
    expect(view.title()).toBe("remote");
    expect(client.getMutationCache().hasListeners()).toBe(false);
  } finally {
    onlineManager.setOnline(true);
    cache.dispose();
    view.unsubscribe();
    client.clear();
  }
});

test("a write that never settles does not delay other work, and disposal ends its hold", async () => {
  const client = new QueryClient();
  const view = observedProject(client, { title: "old" });
  const routes: (boolean | undefined)[] = [];
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    revalidate: async (refreshSession) => {
      routes.push(refreshSession);
    },
  });
  try {
    void new MutationObserver(client, {
      meta: { optimistic: [projectKey] },
      mutationFn: () => new Promise<void>(() => {}),
    }).mutate();
    await advanceTimersAsync(0);
    await cache.receive({ ...change("session") });
    await cache.receive(taskChange());
    await advanceTimersAsync(25);
    expect(routes).toEqual([true]);
    expect(client.getMutationCache().hasListeners()).toBe(true);
    cache.dispose();
    expect(client.getMutationCache().hasListeners()).toBe(false);
  } finally {
    cache.dispose();
    view.unsubscribe();
    client.clear();
  }
});
