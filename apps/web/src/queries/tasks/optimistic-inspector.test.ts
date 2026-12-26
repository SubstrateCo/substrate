import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { testRealtimeCache } from "../realtime/test-support";
import { testQueryClient } from "../test-support";
import { taskUpdateOptions } from "./mutations";
import { expect, test, vi } from "bun:test";

test("a task hint cannot replace an inspector's pending property edit with the old server value", async () => {
  vi.useFakeTimers();
  const client = testQueryClient();
  const key = queryKeys.taskInspector("org", "project", "task");
  const before = { tasks: [{ entityId: "task", title: "Old" }], links: [] };
  let reads = 0;
  const read = async () => {
    reads++;
    return before;
  };
  const stop = new QueryObserver(client, {
    queryKey: key,
    initialData: before,
    staleTime: Infinity,
    queryFn: read,
  }).subscribe(() => {});
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const update = new MutationObserver(client, {
    ...taskUpdateOptions(client, "org", "project"),
    mutationFn: async () => {
      await commit.promise;
      throw new Error("Rejected");
    },
  });
  const pending = update.mutate({ taskEntityId: "task", title: "New" }).catch(() => undefined);
  try {
    await advanceTimersAsync(0);
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "tasks",
      projectId: "project",
      taskIds: ["task"],
    });
    await advanceTimersAsync(25);
    expect(client.getQueryData(key)).toEqual({
      ...before,
      tasks: [{ entityId: "task", title: "New" }],
    });
    expect(reads).toBe(0);
    commit.resolve();
    await pending;
    await advanceTimersAsync(25);
    expect(client.getQueryData(key)).toEqual(before);
    expect(reads).toBeGreaterThan(0);
  } finally {
    commit.resolve();
    await pending;
    cache.dispose();
    stop();
    vi.useRealTimers();
  }
});
