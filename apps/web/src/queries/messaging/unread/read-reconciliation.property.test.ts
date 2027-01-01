import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { testChange, testRealtimeCache } from "../../realtime/test-support";
import { conversationReadOptions, type UnreadRows } from "./read-state";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test, vi } from "bun:test";

function fixture() {
  vi.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected" });
  // This is server state, not a model of the cache's patch or invalidation rules.
  const server = new Map([
    ["conversation", 3],
    ["untouched", 7],
  ]);
  const snapshot = (conversationId?: string): UnreadRows =>
    [...server].flatMap(([id, count]) =>
      count > 0 && (!conversationId || id === conversationId)
        ? [
            {
              conversationId: id,
              unreadCount: count,
              badgeCount: count,
              mentionCount: 0,
              firstUnreadMessageId: `${id}-${count}`,
              unreadReplyThreadIds: [],
            },
          ]
        : [],
    );
  const requests: {
    kind: "row" | "full";
    rows: UnreadRows;
    resolve: (rows: UnreadRows) => void;
  }[] = [];
  const work = { full: 0, row: 0, unrelated: 0 };
  const loadUnrelated = async () => {
    work.unrelated++;
    return [];
  };
  const load = (kind: "row" | "full", conversationId?: string) => {
    work[kind]++;
    const response = Promise.withResolvers<UnreadRows>();
    requests.push({ kind, rows: snapshot(conversationId), resolve: response.resolve });
    return response.promise;
  };
  const stops = [
    new QueryObserver(client, {
      queryKey: queryKeys.messageUnread("org"),
      initialData: snapshot(),
      staleTime: Infinity,
      queryFn: () => load("full"),
    }).subscribe(() => {}),
  ];
  const unrelated = [
    queryKeys.messageUnread("other-org"),
    queryKeys.messages("org", "conversation"),
    queryKeys.attention("user"),
  ] satisfies QueryKey[];
  for (const queryKey of unrelated) {
    stops.push(
      new QueryObserver(client, {
        queryKey,
        initialData: ["unchanged"],
        staleTime: Infinity,
        queryFn: loadUnrelated,
      }).subscribe(() => {}),
    );
  }
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadUnread: ({ data }) => {
      expect(data).toEqual({ organizationId: "org", conversationId: "conversation" });
      return load("row", data.conversationId);
    },
  });
  const posts: Promise<unknown>[] = [];
  const releasePosts: (() => void)[] = [];
  return {
    client,
    connection,
    work,
    server,
    requests,
    snapshot,
    hint: () =>
      cache.receive(
        testChange({ domain: "messaging", scope: "read", conversationId: "conversation" }),
      ),
    async read() {
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<void>();
      releasePosts.push(() => response.resolve());
      const pending = new MutationObserver(
        client,
        conversationReadOptions(client, "org", undefined, async () => {
          started.resolve();
          await response.promise;
          return { read: true as const, moved: true, cleared: false };
        }),
      )
        .mutate({ conversationId: "conversation", messageId: "read-target" })
        .catch(() => {});
      posts.push(pending);
      await started.promise;
      return {
        // Committing a POST and receiving its response are deliberately separate.
        commit: () => server.set("conversation", 0),
        async respond() {
          response.resolve();
          await pending;
          await advanceTimersAsync();
        },
        lose() {
          response.reject(new Error("Response lost after commit"));
          return pending;
        },
      };
    },
    async deliver(index: number) {
      const [request] = requests.splice(index, 1);
      expect(request).toBeDefined();
      request!.resolve(request!.rows);
      await advanceTimersAsync();
    },
    async drain(newest: boolean) {
      // Each batch/trailing window is 5 ms. Stop after a full quiet 10 ms window;
      // cap at 100 ms so a refetch loop fails instead of hanging the test.
      for (let elapsed = 0; elapsed < 100; elapsed += 10) {
        if (requests.length) await this.deliver(newest ? requests.length - 1 : 0);
        const reads = work.full + work.row;
        await advanceTimersAsync(10);
        const state = client.getQueryState(queryKeys.messageUnread("org"));
        const settled = state?.fetchStatus === "idle" && !state.isInvalidated;
        if (requests.length === 0 && reads === work.full + work.row && settled) return;
      }
      throw new Error("Unread reconciliation did not become quiet within 100 ms");
    },
    assertCurrent() {
      const actual = client.getQueryData<UnreadRows>(queryKeys.messageUnread("org"));
      expect(actual?.toSorted((a, b) => a.conversationId.localeCompare(b.conversationId))).toEqual(
        snapshot().toSorted((a, b) => a.conversationId.localeCompare(b.conversationId)),
      );
      expect(work.unrelated).toBe(0);
      for (const key of unrelated) {
        expect(client.getQueryData(key)).toEqual(["unchanged"]);
        expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      }
    },
    async close() {
      connection.close();
      cache.dispose();
      for (const request of requests) request.resolve(request.rows);
      for (const stop of stops) stop();
      client.clear();
      for (const release of releasePosts) release();
      await Promise.all(posts);
      vi.useRealTimers();
    },
  };
}

propTest(
  "first-sync read receipts and other-device hints converge within scoped fetch budgets",
  { seed: 43101, maxRuns: 100 },
  property(
    gen.constantFrom("before-response", "after-response", "timeout", "stale"),
    gen.bool(),
    gen.bool(),
    gen.bool(),
    async (sync, lost, otherDeviceFirst, newest, cx) => {
      cx.collect(`${sync}/${lost ? "lost" : "received"}`);
      const app = fixture();
      try {
        const post = await app.read();
        await app.hint(); // Hold an older GET across both writes.
        if (otherDeviceFirst) app.server.set("conversation", 2);
        post.commit();
        if (!otherDeviceFirst) app.server.set("conversation", 2);
        await app.hint();
        if (sync === "before-response") app.connection.update({ health: "fresh" });
        if (lost) await post.lose();
        else await post.respond();
        if (sync === "after-response") app.connection.update({ health: "fresh" });
        if (sync === "stale") app.connection.update({ health: "stale" });
        await advanceTimersAsync(260, 10);
        await app.drain(newest);
        app.assertCurrent();
        expect(app.work.row).toBeLessThanOrEqual(2);
        expect(app.work.full).toBeLessThanOrEqual(2);
        if (sync === "before-response" || sync === "after-response" || lost)
          expect(app.work.full).toBe(0);
        else expect(app.work.full).toBeGreaterThan(0);
      } finally {
        await app.close();
      }
    },
  ),
);

for (const stale of [false, true]) {
  const sync = stale ? "stale" : "timeout";
  test(`other-device hint during pending fallback schedules fresh authoritative unread (${sync})`, async () => {
    const app = fixture();
    try {
      const post = await app.read();
      post.commit();
      await post.respond();
      if (stale) app.connection.update({ health: "stale" });
      await advanceTimersAsync(260, 10);
      expect(app.requests).toHaveLength(1);
      app.server.set("conversation", 2);
      await app.hint();
      await advanceTimersAsync(10);
      // The refresh waits for the old read instead of cancelling it. Its snapshot may
      // briefly display; the hint still requires a read that started after the change.
      await app.deliver(0);
      await app.drain(false);
      app.assertCurrent();
      expect(app.work).toEqual({ full: 2, row: 0, unrelated: 0 });
    } finally {
      await app.close();
    }
  });
}

for (const [lostSecond, stale] of [
  [false, false],
  [false, true],
  [true, false],
  [true, true],
]) {
  const outcome = `${stale ? "stale" : "timeout"}/${lostSecond ? "lost" : "received"}`;
  test(`late row GET cannot overwrite a newer fallback GET during overlapping first-sync reads (${outcome})`, async () => {
    const app = fixture();
    try {
      const first = await app.read();
      const second = await app.read();
      await app.hint();
      first.commit();
      second.commit();
      await first.respond();
      app.server.set("conversation", 2); // Distinct from the held row GET's original count, 3.
      if (lostSecond) await second.lose();
      else await second.respond();
      if (stale) app.connection.update({ health: "stale" });
      await advanceTimersAsync(260, 10);
      const full = app.requests.findLastIndex((request) => request.kind === "full");
      expect(full).toBeGreaterThanOrEqual(0);
      await app.deliver(full);
      app.assertCurrent();
      const oldRow = app.requests.findIndex((request) => request.kind === "row");
      expect(oldRow).toBeGreaterThanOrEqual(0);
      await app.deliver(oldRow);
      app.assertCurrent();
      await app.drain(true);
      app.assertCurrent();
      expect(app.work.row).toBe(1);
      expect(app.work.full).toBeLessThanOrEqual(3);
    } finally {
      await app.close();
    }
  });
}
