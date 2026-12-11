import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { conversationReadOptions, unreadCountsOptions } from "../messaging/unread/read-state";
import { testRealtimeCache } from "./test-support";
import type { unreadCounts } from "@/api/messaging/read-state";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Row = Awaited<ReturnType<typeof unreadCounts>>[number];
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
  { fail = false, load }: { fail?: boolean; load?: () => Promise<Row[]> } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fullReads: number[] = [];
  const oneReads: (string | undefined)[] = [];
  const observer = new QueryObserver(client, {
    ...unreadCountsOptions("org"),
    staleTime: Infinity,
    queryFn: async () => {
      fullReads.push(1);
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
  return {
    client,
    cache,
    observer,
    fullReads,
    oneReads,
    hint: (conversationId: string) =>
      cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        scope: "messages",
        conversationId,
        messageId: crypto.randomUUID(),
        threadId: null,
      }),
    editHint: (conversationId: string) =>
      cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        scope: "edits",
        conversationId,
        messageId: crypto.randomUUID(),
        threadId: null,
      }),
    readHint: (conversationId: string) =>
      cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        scope: "read",
        conversationId,
      }),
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
      const read = new MutationObserver(
        f.client,
        conversationReadOptions(f.client, "org", true, async () => {
          await commit.promise;
          return { read: true as const, moved: true, cleared: true, unread: null };
        }),
      ).mutate({ conversationId: "b", messageId: crypto.randomUUID() });
      await advanceTimersAsync(0);
      stored.splice(1, 1);
      if (echo === "before") await f.readHint("b");
      commit.resolve();
      await read;
      if (echo === "after") await f.readHint("b");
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

for (const change of ["access", "forbidden"] as const)
  test(`a recount started before ${change} cannot restore an old unread row`, async () => {
    const recount = Promise.withResolvers<Row[]>();
    const stored = [row("a", 1)];
    const f = fixture(stored, { load: () => recount.promise });
    try {
      await f.loaded();
      await f.hint("a");
      expect(f.oneReads).toEqual(["a"]);
      stored.length = 0;
      if (change === "forbidden") await f.cache.forbidden();
      else
        await f.cache.receive({
          version: 1,
          type: "change",
          id: crypto.randomUUID(),
          organizationId: "org",
          domain: "access",
        });
      expect(f.observer.getCurrentResult().data).toEqual([]);
      recount.resolve([row("a", 9)]);
      await advanceTimersAsync(10);
      expect(f.observer.getCurrentResult().data).toEqual([]);
      expect(f.oneReads).toEqual(["a"]);
    } finally {
      recount.resolve([]);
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

test("an unread list that is loading is read whole, also after a read", async () => {
  const stored = [row("a", 1)];
  const f = fixture(stored);
  try {
    await f.loaded();
    void f.observer.refetch();
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads.length).toBeGreaterThan(0);
    // A read that starts while the list loads cannot write its row, so the list is read again.
    void f.observer.refetch();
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
    expect(f.oneReads).toEqual([]);
    expect(f.fullReads.length).toBeGreaterThan(1);
  } finally {
    f.close();
  }
});
