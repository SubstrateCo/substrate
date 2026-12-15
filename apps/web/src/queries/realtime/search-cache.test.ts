import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { InfiniteQueryObserver } from "@tanstack/react-query";

import { searchPagesOptions } from "../context/search";
import { AppQueryClient, queryDefaults } from "../defaults";
import { queryKeys } from "../keys";
import { createRealtimeHealth } from "./health";
import { createRealtimeStaleTime } from "./stale-time";
import { coveredReady, testChange, testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function fixture() {
  const health = createRealtimeHealth();
  health.open("org").update({ socket: "connected", health: "fresh" });
  const client = new AppQueryClient({
    defaultOptions: { queries: { ...queryDefaults, staleTime: createRealtimeStaleTime(health) } },
  });
  let reads = 0;
  let rows = [{ id: "record", kind: "project" as const, title: "Original" }];
  const options = {
    ...searchPagesOptions({ organizationId: "org", query: "release", kind: "all" }),
    queryFn: async () => {
      reads++;
      return rows;
    },
  };
  const observe = () => {
    const observer = new InfiniteQueryObserver(client, options);
    const stop = observer.subscribe(() => {});
    return { observer, stop };
  };
  return {
    client,
    health,
    options,
    observe,
    reads: () => reads,
    replace: (next: typeof rows) => {
      rows = next;
    },
  };
}

test("an unchanged search stays reusable beyond 30 seconds while realtime is healthy", async () => {
  const f = fixture();
  const first = f.observe();
  await advanceTimersAsync(1);
  first.stop();
  await advanceTimersAsync(31_000);
  const revisit = f.observe();
  try {
    await advanceTimersAsync(1);
    expect(revisit.observer.getCurrentResult().data?.pages.flat()).toEqual([
      { id: "record", kind: "project", title: "Original" },
    ]);
    expect(f.reads()).toBe(1);
  } finally {
    revisit.stop();
    f.client.clear();
  }
});

test.each([
  testChange({ domain: "records", entityType: "project", entityId: "new", aspects: ["detail"] }),
  testChange({ domain: "records", entityType: "project", entityId: "new", aspects: ["count"] }),
  testChange({ domain: "organization" }),
  testChange({ domain: "interfaces", entityId: "new" }),
  testChange({ domain: "messaging", scope: "members" }),
  testChange({ domain: "messaging", scope: "messages", conversationId: "conversation" }),
])(
  "$domain $scope $aspects changes invalidate search membership without eagerly reading it",
  async (event) => {
    const f = fixture();
    const first = f.observe();
    await advanceTimersAsync(1);
    const cache = testRealtimeCache(f.client, { batchMs: 5 });
    try {
      f.replace([{ id: "new", kind: "project", title: "New match" }]);
      await cache.receive(event);
      await advanceTimersAsync(25);
      expect(f.client.getQueryState(f.options.queryKey)?.isInvalidated).toBe(true);
      expect(f.reads()).toBe(1);
      first.stop();
      const revisit = f.observe();
      try {
        await advanceTimersAsync(1);
        expect(revisit.observer.getCurrentResult().data?.pages.flat()).toEqual([
          { id: "new", kind: "project", title: "New match" },
        ]);
        expect(f.reads()).toBe(2);
      } finally {
        revisit.stop();
      }
    } finally {
      first.stop();
      cache.dispose();
      f.client.clear();
    }
  },
);

test("access loss removes inactive search results and rechecks an open search", async () => {
  const f = fixture();
  const open = f.observe();
  await advanceTimersAsync(1);
  const inactive = searchPagesOptions({ organizationId: "org", query: "other", kind: "all" });
  f.client.setQueryData(inactive.queryKey, {
    pages: [[{ id: "private", kind: "project", title: "Private" }]],
    pageParams: [undefined],
  });
  f.client.setQueryData([...queryKeys.searchPages("other-org"), { query: "other" }], "untouched");
  f.replace([]);
  const cache = testRealtimeCache(f.client);
  try {
    await cache.receive(testChange({ domain: "access" }));
    await advanceTimersAsync(1);
    expect(f.client.getQueryData(inactive.queryKey)).toBeUndefined();
    expect(open.observer.getCurrentResult().data?.pages.flat()).toEqual([]);
    expect(f.reads()).toBe(2);
    expect(f.client.getQueryData([...queryKeys.searchPages("other-org"), { query: "other" }])).toBe(
      "untouched",
    );
  } finally {
    open.stop();
    cache.dispose();
    f.client.clear();
  }
});

test("a reconnect recovers search changes missed while disconnected", async () => {
  const f = fixture();
  const open = f.observe();
  await advanceTimersAsync(1);
  f.replace([{ id: "new", kind: "project", title: "Missed match" }]);
  const cache = testRealtimeCache(f.client);
  try {
    await cache.receive(coveredReady({ coveredMs: 0 }));
    await advanceTimersAsync(100);
    expect(open.observer.getCurrentResult().data?.pages.flat()).toEqual([
      { id: "new", kind: "project", title: "Missed match" },
    ]);
    expect(f.reads()).toBe(2);
  } finally {
    open.stop();
    cache.dispose();
    f.client.clear();
  }
});
