import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  conversationReadOptions,
  unreadCountsOptions,
  type unreadCounts,
  type UnreadRows,
} from "../messaging/unread/read-state";
import { testChange, testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Row = UnreadRows[number];
const row = (conversationId: string, unreadCount: number): Row => ({
  conversationId,
  unreadCount,
  mentionCount: 0,
  badgeCount: 0,
  firstUnreadMessageId: `${conversationId}-first`,
  unreadReplyThreadIds: [],
});

function fixture(
  stored: Row[],
  {
    fail = false,
    load,
    loadFull,
  }: {
    fail?: boolean;
    load?: () => Promise<Row[]>;
    loadFull?: () => Promise<Row[]>;
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fullReads: number[] = [];
  const oneReads: (string | undefined)[] = [];
  const observer = new QueryObserver(client, {
    ...unreadCountsOptions("org"),
    staleTime: Infinity,
    queryFn: async () => {
      fullReads.push(1);
      if (loadFull) return loadFull();
      return stored.map((item) => ({ ...item }));
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  // SAFETY: the cache reads only `data.conversationId`.
  const loadUnread = (async ({ data }: Parameters<typeof unreadCounts>[0]) => {
    oneReads.push(data.conversationId);
    if (fail) throw new Error("Unavailable");
    if (load) return load();
    return stored.filter((item) => item.conversationId === data.conversationId);
  }) as typeof unreadCounts;
  const cache = testRealtimeCache(client, { batchMs: 5, loadUnread });
  const hint = (conversationId: string, scope: "messages" | "edits" | "read") => {
    const event = { domain: "messaging", scope, conversationId } as const;
    return cache.receive(
      testChange(
        scope === "read" ? event : { ...event, messageId: crypto.randomUUID(), threadId: null },
      ),
    );
  };
  return {
    client,
    cache,
    observer,
    fullReads,
    oneReads,
    hint: (conversationId: string) => hint(conversationId, "messages"),
    editHint: (conversationId: string) => hint(conversationId, "edits"),
    readHint: (conversationId: string) => hint(conversationId, "read"),
    async loaded() {
      await observer.refetch();
      fullReads.length = 0;
    },
    close() {
      cache.dispose();
      unsubscribe();
      client.clear();
    },
  };
}

for (const live of [true, false])
  test(`a thread read superseded by a reply recount reconciles via ${live ? "its echo" : "a list refresh"}`, async () => {
    const stored: Row[] = [];
    const f = fixture(stored);
    const commit = Promise.withResolvers<void>();
    try {
      await f.loaded();
      const messageId = crypto.randomUUID();
      const threadId = crypto.randomUUID();
      const hint = testChange({ domain: "messaging", scope: "read", conversationId: "b" });
      stored.push({ ...row("b", 1), firstUnreadMessageId: null, unreadReplyThreadIds: [threadId] });
      const read = new MutationObserver(
        f.client,
        conversationReadOptions(f.client, "org", live, async () => {
          await commit.promise;
          return {
            read: true as const,
            moved: true,
            cleared: true,
            unread: null,
            readChangeId: hint.id,
          };
        }),
      ).mutate({ conversationId: "b", messageId, threadId });
      await advanceTimersAsync(0);
      await f.cache.receive(
        testChange({
          domain: "messaging",
          scope: "messages",
          conversationId: "b",
          messageId,
          threadId,
        }),
      );
      await advanceTimersAsync(10);
      expect(f.observer.getCurrentResult().data).toEqual(stored);
      stored.pop();
      commit.resolve();
      expect((await read).patched).toBe(false);
      if (live) await f.cache.receive(hint);
      await advanceTimersAsync(10);
      expect(f.oneReads).toEqual(live ? ["b", "b"] : ["b"]);
      expect(f.fullReads).toHaveLength(live ? 0 : 1);
      expect(f.observer.getCurrentResult().data).toEqual([]);
    } finally {
      commit.resolve();
      f.close();
    }
  });

test("a new message recounts only its conversation's unread row", async () => {
  const stored = [row("a", 1), row("b", 2)];
  const f = fixture(stored);
  try {
    await f.loaded();
    stored[1] = row("b", 3);
    await f.hint("b");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 1), row("b", 3)]);
    // A conversation with nothing unread leaves the list; a new one joins it.
    stored.splice(0, 1);
    stored.push(row("c", 1));
    await f.hint("a");
    await f.hint("c");
    await advanceTimersAsync(10);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([row("b", 3), row("c", 1)]);
  } finally {
    f.close();
  }
});

test("an unread hint burst uses at most two row reads and preserves its trailing change", async () => {
  const first = Promise.withResolvers<Row[]>();
  const stored = [row("a", 1), row("b", 2)];
  let reads = 0;
  const f = fixture(stored, {
    load: async () => {
      reads++;
      return reads === 1 ? first.promise : stored.filter((item) => item.conversationId === "a");
    },
  });
  try {
    await f.loaded();
    await f.hint("a");
    for (let i = 0; i < 20; i++) await f.hint("a");
    stored[0] = row("a", 22);
    first.resolve([row("a", 2)]);
    await advanceTimersAsync(30);
    expect(f.oneReads).toEqual(["a", "a"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 22), row("b", 2)]);
  } finally {
    first.resolve([]);
    f.close();
  }
});

test("settled unread reads still coalesce a burst without mixing conversations", async () => {
  const stored = [row("a", 1), row("b", 2)];
  const f = fixture(stored);
  try {
    await f.loaded();
    for (let i = 0; i < 10; i++) {
      await f.hint("a");
      await f.hint("b");
    }
    stored[0] = row("a", 11);
    stored[1] = row("b", 12);
    await advanceTimersAsync(30);
    expect(f.oneReads.filter((id) => id === "a")).toHaveLength(2);
    expect(f.oneReads.filter((id) => id === "b")).toHaveLength(2);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual(stored);
    // Once the burst ends, the next hint must start a new read.
    stored[0] = row("a", 13);
    await f.hint("a");
    await advanceTimersAsync(30);
    expect(f.oneReads.filter((id) => id === "a")).toHaveLength(3);
    expect(f.observer.getCurrentResult().data).toEqual(stored);
  } finally {
    f.close();
  }
});

test("a failed trailing unread recount falls back to the complete list", async () => {
  const stored = [row("a", 1)];
  let reads = 0;
  const f = fixture(stored, {
    load: async () => {
      if (++reads > 1) throw new Error("Unavailable");
      return [row("a", 2)];
    },
  });
  try {
    await f.loaded();
    await f.hint("a");
    await f.hint("a");
    stored[0] = row("a", 3);
    await advanceTimersAsync(30);
    expect(f.oneReads).toEqual(["a", "a"]);
    expect(f.fullReads).toEqual([1]);
    expect(f.observer.getCurrentResult().data).toEqual(stored);
  } finally {
    f.close();
  }
});

for (const change of ["access", "forbidden", "dispose"] as const)
  for (const scenario of [
    "leading in flight",
    "trailing queued",
    "leading settled with trailing queued",
  ] as const)
    test(`${change} cancels pending unread work: ${scenario}`, async () => {
      const first = Promise.withResolvers<Row[]>();
      const stored = [row("a", 1)];
      const f = fixture(stored, { load: () => first.promise });
      try {
        await f.loaded();
        await f.hint("a");
        if (scenario !== "leading in flight") await f.hint("a");
        expect(f.oneReads).toEqual(["a"]);
        if (scenario === "leading settled with trailing queued") {
          first.resolve([row("a", 2)]);
          await advanceTimersAsync(0);
        }
        stored.length = 0;
        if (change === "dispose") f.cache.dispose();
        else if (change === "forbidden") await f.cache.forbidden();
        else await f.cache.receive(testChange({ domain: "access" }));
        const before = f.observer.getCurrentResult().data;
        const fullReads = f.fullReads.length;
        first.resolve([row("a", 99)]);
        await advanceTimersAsync(30);
        expect(f.oneReads).toEqual(["a"]);
        expect(f.fullReads).toHaveLength(fullReads);
        expect(f.observer.getCurrentResult().data).toEqual(before);
        if (change !== "dispose") expect(before).toEqual([]);
      } finally {
        first.resolve([]);
        f.close();
      }
    });

test("a hint received during the trailing unread read is not lost", async () => {
  const trailing = Promise.withResolvers<Row[]>();
  const stored = [row("a", 1)];
  let reads = 0;
  const f = fixture(stored, {
    load: async () => (++reads === 2 ? trailing.promise : stored.map((item) => ({ ...item }))),
  });
  try {
    await f.loaded();
    await f.hint("a");
    await f.hint("a");
    await advanceTimersAsync(6);
    expect(f.oneReads).toEqual(["a", "a"]);
    await f.hint("a");
    stored[0] = row("a", 4);
    trailing.resolve([row("a", 3)]);
    await advanceTimersAsync(30);
    expect(f.oneReads).toEqual(["a", "a", "a"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual(stored);
  } finally {
    trailing.resolve([]);
    f.close();
  }
});

test("a trailing unread read waits for an optimistic write that started during the burst", async () => {
  const stored = [row("a", 1)];
  const f = fixture(stored);
  const commit = Promise.withResolvers<void>();
  try {
    await f.loaded();
    await f.hint("a");
    await f.hint("a");
    await advanceTimersAsync(0);
    const update = new MutationObserver(f.client, {
      meta: { optimistic: [queryKeys.messageUnread("org")] },
      mutationFn: () => commit.promise,
      onMutate: () => {
        f.client.setQueryData(queryKeys.messageUnread("org"), []);
      },
    }).mutate();
    await advanceTimersAsync(20);
    expect(f.oneReads).toEqual(["a"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([]);
    stored[0] = row("a", 3);
    commit.resolve();
    await update;
    await advanceTimersAsync(20);
    expect(f.oneReads).toEqual(["a"]);
    expect(f.fullReads).toEqual([1]);
    expect(f.observer.getCurrentResult().data).toEqual(stored);
  } finally {
    commit.resolve();
    f.close();
  }
});

test("a read on any device recounts only the conversation it read", async () => {
  const stored = [row("a", 1), row("b", 2)];
  const f = fixture(stored);
  try {
    await f.loaded();
    stored.splice(1, 1);
    await f.readHint("b");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 1)]);
  } finally {
    f.close();
  }
});

for (const outcome of ["no-op", "failed"] as const)
  for (const order of ["before", "after"] as const)
    test(`a ${outcome} thread read finishing ${order} a pending recount preserves timeline unread`, async () => {
      const recount = Promise.withResolvers<Row[]>();
      const response = Promise.withResolvers<void>();
      const stored: Row[] = [];
      const f = fixture(stored, { load: () => recount.promise });
      try {
        await f.loaded();
        stored.push(row("b", 1));
        await f.hint("b");
        expect(f.oneReads).toEqual(["b"]);
        const read = new MutationObserver(
          f.client,
          conversationReadOptions(f.client, "org", true, async () => {
            await response.promise;
            if (outcome === "failed") throw new Error("Unavailable");
            return { read: true as const, moved: false, cleared: false };
          }),
        ).mutate({ conversationId: "b", messageId: "reply", threadId: "thread" });
        await advanceTimersAsync(0);
        if (order === "after") {
          recount.resolve(stored);
          await advanceTimersAsync(10);
        }
        response.resolve();
        const result = await read.then(
          () => "no-op",
          () => "failed",
        );
        expect(result).toBe(outcome);
        if (order === "before") recount.resolve(stored);
        await advanceTimersAsync(10);
        expect(f.observer.getCurrentResult().data).toEqual(stored);
        expect(f.oneReads).toEqual(["b"]);
        expect(f.fullReads).toHaveLength(1);
      } finally {
        f.close();
      }
    });

test("a local no-op read leaves another device's read hint to recount the conversation", async () => {
  const stored = [row("b", 1)];
  const f = fixture(stored);
  try {
    await f.loaded();
    await new MutationObserver(
      f.client,
      conversationReadOptions(f.client, "org", true, async () => ({
        read: true as const,
        moved: false,
        cleared: false,
      })),
    ).mutate({ conversationId: "b", messageId: crypto.randomUUID() });
    stored.pop();
    await f.readHint("b");
    await advanceTimersAsync(10);
    expect(f.observer.getCurrentResult().data).toEqual([]);
    expect(f.oneReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
  } finally {
    f.close();
  }
});

test("an edited or deleted message recounts only its conversation's unread row", async () => {
  const stored = [row("a", 1), row("b", 2)];
  const f = fixture(stored);
  try {
    await f.loaded();
    // A deletion took one unread message with it.
    stored[1] = row("b", 1);
    await f.editHint("b");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 1), row("b", 1)]);
  } finally {
    f.close();
  }
});

test("a different device's read can arrive before the echo of a successful local read", async () => {
  const stored = [row("b", 2)];
  const f = fixture(stored);
  const local = testChange({ domain: "messaging", scope: "read", conversationId: "b" });
  try {
    await f.loaded();
    stored[0] = row("b", 1);
    await new MutationObserver(
      f.client,
      conversationReadOptions(f.client, "org", true, async () => ({
        read: true as const,
        moved: true,
        cleared: true,
        unread: stored[0]!,
        readChangeId: local.id,
      })),
    ).mutate({ conversationId: "b", messageId: crypto.randomUUID() });
    stored.pop();
    await f.readHint("b");
    await advanceTimersAsync(10);
    expect(f.observer.getCurrentResult().data).toEqual([]);
    await f.cache.receive(local);
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
  } finally {
    f.close();
  }
});

for (const echo of ["before", "after"] as const)
  test(`while realtime is live, a read whose echo arrives ${echo} its response reads the unread row at most once`, async () => {
    const stored = [row("a", 1), row("b", 2)];
    const f = fixture(stored);
    const notifications = vi.fn(async () => 0);
    const unsubscribe = new QueryObserver(f.client, {
      queryKey: queryKeys.notificationUnread("org"),
      initialData: 0,
      staleTime: Infinity,
      queryFn: notifications,
    }).subscribe(() => {});
    try {
      await f.loaded();
      const commit = Promise.withResolvers<void>();
      const hint = testChange({ domain: "messaging", scope: "read", conversationId: "b" });
      const read = new MutationObserver(
        f.client,
        conversationReadOptions(f.client, "org", true, async () => {
          await commit.promise;
          return {
            read: true as const,
            moved: true,
            cleared: true,
            unread: null,
            readChangeId: hint.id,
          };
        }),
      ).mutate({ conversationId: "b", messageId: crypto.randomUUID() });
      await advanceTimersAsync(0);
      stored.splice(1, 1);
      if (echo === "before") await f.cache.receive(hint);
      commit.resolve();
      await read;
      if (echo === "after") await f.cache.receive(hint);
      await advanceTimersAsync(10);
      // The response carries the row; an echo that arrives first reads it, a later one does not.
      expect(f.oneReads).toEqual(echo === "before" ? ["b"] : []);
      expect(f.fullReads).toEqual([]);
      // The notifications hint, not the read, refreshes notifications.
      expect(notifications).not.toHaveBeenCalled();
      expect(f.observer.getCurrentResult().data).toEqual([row("a", 1)]);
    } finally {
      unsubscribe();
      f.close();
    }
  });

test("without live realtime, a read writes the unread row its response carries and reads nothing", async () => {
  const stored = [row("a", 1), row("b", 2)];
  const f = fixture(stored);
  try {
    await f.loaded();
    await new MutationObserver(
      f.client,
      conversationReadOptions(f.client, "org", false, async () => ({
        read: true as const,
        moved: true,
        cleared: false,
        unread: { ...row("b", 1), firstUnreadMessageId: null, unreadReplyThreadIds: ["root"] },
      })),
    ).mutate({ conversationId: "b", messageId: crypto.randomUUID() });
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([
      row("a", 1),
      { ...row("b", 1), firstUnreadMessageId: null, unreadReplyThreadIds: ["root"] },
    ]);
  } finally {
    f.close();
  }
});
test("a failed recount reads the whole list instead", async () => {
  const stored = [row("a", 1)];
  const f = fixture(stored, { fail: true });
  try {
    await f.loaded();
    stored[0] = row("a", 2);
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["a"]);
    expect(f.fullReads).toEqual([1]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 2)]);
  } finally {
    f.close();
  }
});

test("an optimistic unread write holds a hint until settlement, then reads the whole list once", async () => {
  const stored = [row("a", 1)];
  const f = fixture(stored);
  const commit = Promise.withResolvers<void>();
  try {
    await f.loaded();
    const update = new MutationObserver(f.client, {
      meta: { optimistic: [queryKeys.messageUnread("org")] },
      mutationFn: () => commit.promise,
      onMutate: () => {
        f.client.setQueryData(queryKeys.messageUnread("org"), []);
      },
    }).mutate();
    await advanceTimersAsync(0);
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads).toEqual([]);
    expect(f.observer.getCurrentResult().data).toEqual([]);
    stored[0] = row("a", 2);
    commit.resolve();
    await update;
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads).toEqual([1]);
    expect(f.observer.getCurrentResult().data).toEqual([row("a", 2)]);
  } finally {
    commit.resolve();
    f.close();
  }
});

test("revocation cancels a held unread refresh even when the optimistic write later settles", async () => {
  const stored = [row("a", 1)];
  const f = fixture(stored);
  const commit = Promise.withResolvers<void>();
  try {
    await f.loaded();
    const update = new MutationObserver(f.client, {
      meta: { optimistic: [queryKeys.messageUnread("org")] },
      mutationFn: () => commit.promise,
    }).mutate();
    await advanceTimersAsync(0);
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads).toEqual([]);
    stored.length = 0;
    await f.cache.forbidden();
    expect(f.observer.getCurrentResult().data).toEqual([]);
    expect(f.fullReads).toEqual([1]);
    commit.resolve();
    await update;
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads).toEqual([1]);
    expect(f.observer.getCurrentResult().data).toEqual([]);
  } finally {
    commit.resolve();
    f.close();
  }
});

for (const trigger of ["hint", "read"] as const)
  test(`an unread list that is loading is read whole after a ${trigger}`, async () => {
    const initial = Promise.withResolvers<Row[]>();
    const stored = [row("a", 2)];
    let reads = 0;
    const f = fixture(stored, {
      loadFull: () => (++reads === 1 ? initial.promise : Promise.resolve(stored)),
    });
    try {
      if (trigger === "hint") await f.hint("a");
      else
        await new MutationObserver(
          f.client,
          conversationReadOptions(f.client, "org", false, async () => ({
            read: true as const,
            moved: true,
            cleared: false,
            unread: null,
          })),
        ).mutate({ conversationId: "a", messageId: crypto.randomUUID() });
      await advanceTimersAsync(10);
      expect(f.fullReads).toEqual(trigger === "hint" ? [1] : [1, 1]);
      expect(f.observer.getCurrentResult().fetchStatus).toBe(
        trigger === "hint" ? "fetching" : "idle",
      );
      initial.resolve([row("a", 1)]);
      await advanceTimersAsync(10);
      expect(f.oneReads).toEqual([]);
      expect(f.fullReads).toEqual([1, 1]);
      expect(f.observer.getCurrentResult().data).toEqual(stored);
    } finally {
      initial.resolve([]);
      f.close();
    }
  });
