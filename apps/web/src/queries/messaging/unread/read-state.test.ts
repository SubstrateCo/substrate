import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { testRealtimeCache } from "../../realtime/test-support";
import { expectInvalidates } from "../../test-support";
import {
  conversationReadOptions,
  invalidateReadState,
  isPaneUnread,
  patchConversationUnread,
  unreadCountsOptions,
  viewConversation,
  watchPaneUnread,
  type UnreadRows,
} from "./read-state";
import { viewingClock } from "./test-support";
import { expect, test, vi } from "bun:test";

const unread = queryKeys.messageUnread("org");
const notifications = queryKeys.notificationUnread("org");
const unrelated = [
  queryKeys.conversations("org"),
  queryKeys.messageUnread("other"),
  queryKeys.notificationUnread("other"),
];

type UnreadRow = UnreadRows[number];
const unreadRow = (conversationId: string, unreadCount: number): UnreadRow => ({
  conversationId,
  unreadCount,
  mentionCount: 0,
  badgeCount: 0,
  firstUnreadMessageId: `${conversationId}-first`,
  unreadReplyThreadIds: [],
});

test("unrelated successful queries cause no unread lookups in an open pane", () => {
  const client = new QueryClient();
  const notify = vi.fn();
  const stop = watchPaneUnread(client, "org", "conversation")(notify);
  const cache = client.getQueryCache();
  const other = cache.build(client, { queryKey: notifications });
  const lookups = vi.spyOn(cache, "get");
  try {
    for (let i = 0; i < 100; i++) other.setData(i);
    const unrelatedReads = lookups.mock.calls.length;
    client.setQueryData(unread, [unreadRow("conversation", 1)]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(unrelatedReads).toBe(0);
  } finally {
    lookups.mockRestore();
    stop();
    client.clear();
  }
});

for (const first of ["selected", "list"] as const)
  test(`a full unread read started during a row read requires fallback when ${first} finishes first`, async () => {
    const client = new QueryClient();
    const selected = Promise.withResolvers<UnreadRow[]>();
    const full = Promise.withResolvers<UnreadRow[]>();
    const initial = [unreadRow("conversation", 1), unreadRow("other", 2)];
    const snapshot = [unreadRow("conversation", 3), unreadRow("other", 4)];
    const observer = new QueryObserver(client, {
      ...unreadCountsOptions("org"),
      initialData: initial,
      staleTime: Infinity,
      queryFn: () => full.promise,
    });
    const stop = observer.subscribe(() => {});
    try {
      const pending = patchConversationUnread(
        client,
        { organizationId: "org", conversationId: "conversation" },
        { load: () => selected.promise },
      );
      const reading = observer.refetch();
      expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
      if (first === "list") {
        full.resolve(snapshot);
        await reading;
      }

      selected.resolve([unreadRow("conversation", 9)]);
      expect(await pending).toBe(false);
      expect(client.getQueryData(unread)).toEqual(first === "list" ? snapshot : initial);

      full.resolve(snapshot);
      await reading;
      expect(client.getQueryData(unread)).toEqual(snapshot);
    } finally {
      selected.resolve([]);
      full.resolve([]);
      stop();
      client.clear();
    }
  });

test("an unread row response cannot patch a recreated list with the same key", async () => {
  const client = new QueryClient();
  const selected = Promise.withResolvers<UnreadRow[]>();
  client.setQueryData(unread, [unreadRow("conversation", 1)]);
  try {
    const pending = patchConversationUnread(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: () => selected.promise },
    );
    client.removeQueries({ queryKey: unread, exact: true });
    const replacement = [unreadRow("conversation", 2), unreadRow("other", 3)];
    client.setQueryData(unread, replacement);

    selected.resolve([unreadRow("conversation", 9)]);
    expect(await pending).toBe(false);
    expect(client.getQueryData(unread)).toEqual(replacement);
  } finally {
    selected.resolve([]);
    client.clear();
  }
});

test("an unread row response makes no write after shouldApply becomes false", async () => {
  const client = new QueryClient();
  const selected = Promise.withResolvers<UnreadRow[]>();
  const initial = [unreadRow("conversation", 1), unreadRow("other", 2)];
  client.setQueryData(unread, initial);
  let allowed = true;
  try {
    const pending = patchConversationUnread(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: () => selected.promise, shouldApply: () => allowed },
    );
    allowed = false;
    selected.resolve([]);

    expect(await pending).toBe(false);
    expect(client.getQueryData(unread)).toEqual(initial);
  } finally {
    selected.resolve([]);
    client.clear();
  }
});

test("a repeated unread result neither writes the list nor wakes the pane", async () => {
  const client = new QueryClient();
  client.setQueryData(unread, [unreadRow("conversation", 1)]);
  const notify = vi.fn();
  const stop = watchPaneUnread(client, "org", "conversation")(notify);
  try {
    const before = client.getQueryState(unread)!.dataUpdateCount;
    for (const conversationId of ["conversation", "already-read"]) {
      expect(
        await patchConversationUnread(
          client,
          { organizationId: "org", conversationId },
          {
            load: async () =>
              conversationId === "conversation" ? [unreadRow(conversationId, 1)] : [],
          },
        ),
      ).toBe(true);
    }
    expect(client.getQueryData(unread)).toEqual([unreadRow("conversation", 1)]);
    expect(client.getQueryState(unread)!.dataUpdateCount - before).toBe(0);
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    client.clear();
  }
});

test("a newer unread patch wins without making the older response request fallback", async () => {
  const client = new QueryClient();
  const older = Promise.withResolvers<UnreadRow[]>();
  client.setQueryData(unread, [unreadRow("conversation", 1), unreadRow("other", 2)]);
  try {
    const pending = patchConversationUnread(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: () => older.promise },
    );
    expect(
      await patchConversationUnread(
        client,
        { organizationId: "org", conversationId: "conversation" },
        { load: async () => [unreadRow("conversation", 3)] },
      ),
    ).toBe(true);
    older.resolve([unreadRow("conversation", 9)]);

    expect(await pending).toBe(true);
    expect(client.getQueryData(unread)).toEqual([
      unreadRow("conversation", 3),
      unreadRow("other", 2),
    ]);
  } finally {
    older.resolve([]);
    client.clear();
  }
});

test("a read that moves the unread marker refreshes unread counts, not notifications", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: true, cleared: false }),
    [unread],
    [notifications, ...unrelated],
  ));

const attention = [queryKeys.attention("viewer"), queryKeys.attentionFocus("viewer", "org")];

for (const { live, cleared } of [
  { live: false, cleared: true },
  { live: false, cleared: false },
  { live: true, cleared: true },
]) {
  test(`a thread read reconciles the original viewer's attention (live at settlement: ${live}, cleared: ${cleared})`, () => {
    const refresh = !live && cleared;
    const affected = [notifications, ...attention];
    const connection = realtimeHealth.open("org");
    connection.update({ socket: "connected", health: live ? "syncing" : "fresh" });
    return expectInvalidates(
      (client) => {
        client.setQueryData(queryKeys.session, { user: { id: "viewer" } });
        return new MutationObserver(
          client,
          conversationReadOptions(client, "org", undefined, async () => {
            connection.update({ health: live ? "fresh" : "syncing" });
            client.setQueryData(queryKeys.session, { user: { id: "next" } });
            return { read: true as const, moved: false, cleared };
          }),
        ).mutate({ conversationId: "conversation", threadId: "thread", messageId: "reply" });
      },
      refresh ? affected : [],
      [
        ...(refresh ? [] : affected),
        unread,
        queryKeys.attentionFocus("viewer", "other"),
        queryKeys.attention("next"),
        queryKeys.attentionFocus("next", "org"),
        ...unrelated,
      ],
    ).finally(() => connection.close());
  });
}

test("clearing sidebar notifications refreshes the viewer's attention without unread counts", () =>
  expectInvalidates(
    (client) => {
      client.setQueryData(queryKeys.session, { user: { id: "viewer" } });
      return invalidateReadState(client, "org", { moved: false, cleared: true });
    },
    [notifications, queryKeys.notificationGroups("org", "all"), ...attention],
    [unread, ...unrelated],
  ));

test("an offline conversation read refreshes unread counts without touching thread following", () =>
  expectInvalidates(
    (client) =>
      new MutationObserver(
        client,
        conversationReadOptions(client, "org", false, async () => ({
          read: true as const,
          moved: true,
          cleared: false,
        })),
      ).mutate({ conversationId: "conversation", messageId: "message" }),
    [unread],
    [queryKeys.threadFollowing("org"), notifications, ...unrelated],
  ));

async function readWithEchoFirst(response: "ok" | "lost") {
  vi.useFakeTimers();
  const client = new QueryClient();
  let reads = 0;
  const read = async () => {
    reads++;
    return [];
  };
  const view = new QueryObserver(client, {
    queryKey: unread,
    initialData: [],
    staleTime: Infinity,
    networkMode: "always",
    queryFn: () => read(),
  }).subscribe(() => {});
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadUnread: read,
  });
  try {
    const marked = new MutationObserver(
      client,
      conversationReadOptions(client, "org", true, async () => {
        await commit.promise;
        if (response === "lost") throw new Error("The response was lost after the commit");
        return { read: true as const, moved: true, cleared: false };
      }),
    )
      .mutate({ conversationId: "conversation", messageId: "message", viewing: true })
      .catch(() => {});
    await advanceTimersAsync(0);
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      scope: "read",
      conversationId: "conversation",
    });
    await advanceTimersAsync(25);
    commit.resolve();
    await marked;
    await advanceTimersAsync(25);
    return reads;
  } finally {
    commit.resolve();
    cache.dispose();
    view();
    client.clear();
    vi.useRealTimers();
  }
}
test("a read whose realtime echo arrives before its response reads unread counts once", async () => {
  expect(await readWithEchoFirst("ok")).toBe(1);
});

test("a read whose response is lost after the commit still reads its echo's change once", async () => {
  expect(await readWithEchoFirst("lost")).toBe(1);
});

test("an offline first read fails instead of waiting to resume when connectivity returns", async () => {
  vi.useFakeTimers();
  const wasOnline = onlineManager.isOnline();
  const client = new QueryClient();
  const failure = new Error("Offline");
  const read = vi.fn(async () => {
    throw failure;
  });
  onlineManager.setOnline(false);
  try {
    const observer = new MutationObserver(
      client,
      conversationReadOptions(client, "org", false, read),
    );
    const result = observer
      .mutate({ conversationId: "conversation", messageId: "message", viewing: true })
      .catch((error: Error) => error);
    await advanceTimersAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().isPaused).toBe(false);
    expect(observer.getCurrentResult().status).toBe("error");
    expect(await result).toBe(failure);
  } finally {
    onlineManager.setOnline(wasOnline);
    client.clear();
    vi.useRealTimers();
  }
});

async function paneReads(fail: (call: number) => boolean = () => false) {
  const sent: {
    messageId: string;
    viewing: boolean;
    renewal: boolean;
    at: number;
  }[] = [];
  const time = await viewingClock();
  let active: ReturnType<typeof viewConversation> | undefined;
  let activeKey: string | undefined;
  let onUnread: (() => void) | undefined;
  const show = (messageId: string | undefined, key = "org:conversation:") => {
    if (active && activeKey === key) {
      active.update(messageId);
      return;
    }
    active?.stop();
    activeKey = key;
    active = viewConversation(
      async (targetMessageId, viewing, renewal = false) => {
        sent.push({
          messageId: targetMessageId,
          viewing,
          renewal,
          at: time.clock.currentTimeMillisUnsafe(),
        });
        if (fail(sent.length)) throw new Error("Unavailable");
      },
      {
        initialMessageId: messageId,
        clock: time.clock,
        isForeground: () => true,
        listen: () => () => {},
        watchUnread: (unread) => {
          onUnread = unread;
          return () => {
            onUnread = undefined;
          };
        },
      },
    );
  };
  return {
    ...time,
    sent,
    show,
    stop: () => {
      active?.stop();
      active = undefined;
      activeKey = undefined;
    },
    unreadArrives: () => onUnread?.(),
  };
}

test("switching to another timeline ends the old lease and reads the new timeline", async () => {
  await using pane = await paneReads();
  try {
    pane.show("first");
    await pane.advance(5_000);
    pane.show("reply", "org:conversation:thread");
    await pane.advance(0);
    expect(
      pane.sent
        .filter(({ messageId }) => messageId === "first")
        .map(({ viewing, renewal }) => [viewing, renewal]),
    ).toEqual([
      [true, false],
      [false, false],
    ]);
    expect(pane.sent.filter(({ messageId }) => messageId === "reply")).toMatchObject([
      { messageId: "reply", viewing: true, renewal: false },
    ]);
  } finally {
    pane.stop();
    await pane.advance(0);
  }
});

test("closing a pane ends its lease and cancels future renewals", async () => {
  await using pane = await paneReads();
  pane.show("first");
  await pane.advance(5_000);
  pane.stop();
  await pane.advance(60_000);
  expect(pane.sent.map(({ viewing }) => viewing)).toEqual([true, false]);
});

test("a message that arrives under a fresh viewing lease sends no read; the next renewal carries it", async () => {
  await using pane = await paneReads();
  try {
    pane.show("first");
    await pane.advance(5_000);
    pane.show("second");
    await pane.advance(0);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
    ]);
    await pane.advance(25_000);
    expect(pane.sent.map(({ messageId, viewing, at }) => [messageId, viewing, at])).toEqual([
      ["first", true, 0],
      ["second", true, 30_000],
    ]);
    expect(pane.sent[1]!.renewal).toBe(true);
  } finally {
    pane.stop();
  }
});

test("a message still unread under a lease that another device ended is read at once", async () => {
  await using pane = await paneReads();
  try {
    pane.show("first");
    await pane.advance(5_000);
    pane.show("second");
    await pane.advance(0);
    pane.unreadArrives();
    await pane.advance(0);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
      ["second", false],
    ]);
    expect(pane.sent[1]!.at).toBeLessThan(6_000);
  } finally {
    pane.stop();
  }
});

test("only the periodic lease renewal of a read already sent says it is a renewal", async () => {
  await using pane = await paneReads();
  pane.show("first");
  await pane.advance(60_000);
  pane.stop();
  await pane.advance(0);
  expect(pane.sent.map(({ viewing, renewal }) => [viewing, renewal])).toEqual([
    [true, false],
    [true, true],
    [true, true],
    [false, false],
  ]);
});

test("a message read after its lease failed to renew is sent at once", async () => {
  await using pane = await paneReads((call) => call === 2);
  try {
    pane.show("first");
    await pane.advance(30_000);
    await pane.advance(5_000);
    pane.show("late");
    await pane.advance(0);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
      ["first", true],
      ["late", false],
    ]);
  } finally {
    pane.stop();
  }
});

test("a read that changes nothing refreshes nothing", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: false, cleared: false }),
    [],
    [unread, notifications, ...unrelated],
  ));

for (const threadId of [undefined, "thread"]) {
  test(`an unread update before the visible ${threadId ?? "timeline"} message still marks it read`, async () => {
    const client = new QueryClient();
    const sent: string[] = [];
    const viewer = viewConversation(
      async (messageId) => {
        sent.push(messageId);
      },
      {
        initialMessageId: "initial",
        isForeground: () => true,
        listen: () => () => {},
        watchUnread: watchPaneUnread(client, "org", "conversation", threadId),
        isUnread: () => isPaneUnread(client, "org", "conversation", threadId),
        connection: {
          isLive: () => true,
          isOpen: () => true,
          watchLive: () => () => {},
          hold: () => {},
        },
      },
    );
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const row = unreadRow("conversation", 1);
      const elsewhere = [
        {
          ...row,
          firstUnreadMessageId: threadId ? "other" : null,
          unreadReplyThreadIds: ["other-thread"],
        },
      ];
      client.setQueryData(unread, [
        {
          ...row,
          firstUnreadMessageId: threadId ? null : "new",
          unreadReplyThreadIds: threadId ? [threadId] : [],
        },
      ]);
      viewer.update("new");
      expect(sent).toEqual(["initial", "new"]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      client.setQueryData(unread, elsewhere);
      viewer.update("already-read");
      expect(sent).toEqual(["initial", "new"]);
    } finally {
      viewer.stop();
      client.clear();
    }
  });
}

/** A pane whose realtime connection holds its lease while `live`. */
async function livePane(fail: (call: number) => boolean = () => false) {
  const sent: { messageId: string; viewing: boolean; renewal: boolean; at: number }[] = [];
  const holds: boolean[] = [];
  const time = await viewingClock();
  const state = { live: true, foreground: true, open: true };
  let liveChanged: (() => void) | undefined;
  let sync: (() => void) | undefined;
  let onUnread: (() => void) | undefined;
  let active: ReturnType<typeof viewConversation> | undefined;
  let listenAttachments = 0;
  let listenDetachments = 0;
  const show = (messageId: string | undefined) => {
    if (active) {
      active.update(messageId);
      return;
    }
    active = viewConversation(
      async (targetMessageId, viewing, renewal = false) => {
        sent.push({
          messageId: targetMessageId,
          viewing,
          renewal,
          at: time.clock.currentTimeMillisUnsafe(),
        });
        if (fail(sent.length)) throw new Error("Unavailable");
      },
      {
        initialMessageId: messageId,
        clock: time.clock,
        isForeground: () => state.foreground,
        listen: (changed) => {
          listenAttachments++;
          sync = changed;
          return () => {
            listenDetachments++;
            sync = undefined;
          };
        },
        watchUnread: (unread) => {
          onUnread = unread;
          return () => {
            onUnread = undefined;
          };
        },
        connection: {
          isLive: () => state.live,
          isOpen: () => state.open,
          watchLive: (changed) => {
            liveChanged = changed;
            return () => {
              liveChanged = undefined;
            };
          },
          hold: (held) => {
            if (holds.at(-1) !== held) holds.push(held);
          },
        },
      },
    );
  };
  return {
    ...time,
    sent,
    holds,
    show,
    listeners: () => ({ attached: listenAttachments, detached: listenDetachments }),
    stop: () => {
      active?.stop();
      active = undefined;
    },
    setForeground(foreground: boolean) {
      state.foreground = foreground;
      sync?.();
    },
    setLive(live: boolean) {
      state.live = live;
      liveChanged?.();
    },
    /** Sign-out: the socket ends and the workspace closes. */
    close() {
      state.open = false;
      state.live = false;
      liveChanged?.();
    },
    unreadArrives: () => onUnread?.(),
  };
}

test("updating the newest message on one pane keeps listeners and the held lease intact", async () => {
  await using pane = await livePane();
  try {
    pane.show("first");
    await pane.advance(5_000);
    pane.show("second");
    pane.show("third");
    await pane.advance(0);
    expect(pane.listeners()).toEqual({ attached: 1, detached: 0 });
    expect(pane.holds).toEqual([true]);
    expect(pane.sent.map(({ messageId }) => messageId)).toEqual(["first"]);
    pane.show(undefined);
    expect(pane.holds).toEqual([true, false]);
    pane.show("fourth");
    await pane.advance(0);
    expect(pane.holds).toEqual([true, false, true]);
    expect(pane.sent.map(({ messageId }) => messageId)).toEqual(["first", "fourth"]);
  } finally {
    pane.stop();
  }
});

test("a live socket cannot carry a failed first read over to the next message", async () => {
  await using pane = await livePane((call) => call === 1);
  try {
    pane.show("first");
    await pane.advance(0);
    pane.show("second");
    await pane.advance(30_000);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
      ["second", false],
    ]);
  } finally {
    pane.stop();
  }
});

test("a failed unread correction retries even on a live socket", async () => {
  await using pane = await livePane((call) => call === 2);
  try {
    pane.show("first");
    await pane.advance(0);
    pane.show("second");
    pane.unreadArrives();
    await pane.advance(60_000);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
      ["second", false],
      ["second", false],
    ]);
  } finally {
    pane.stop();
  }
});

test("while realtime is live, a focused pane sends one read and nothing for a quiet minute", async () => {
  await using pane = await livePane();
  pane.show("first");
  await pane.advance(60_000);
  pane.stop();
  await pane.advance(0);
  expect(pane.sent.map(({ viewing, renewal }) => [viewing, renewal])).toEqual([[true, false]]);
  expect(pane.holds).toEqual([true, false]);
});

test("while realtime is live, messages arriving after the first 30 s still send no read", async () => {
  await using pane = await livePane();
  try {
    pane.show("first");
    await pane.advance(40_000);
    pane.show("second");
    await pane.advance(50_000);
    pane.show("third");
    await pane.advance(0);
    expect(pane.sent.map(({ messageId }) => messageId)).toEqual(["first"]);
    pane.unreadArrives();
    await pane.advance(0);
    expect(pane.sent.map(({ messageId, renewal }) => [messageId, renewal])).toEqual([
      ["first", false],
      ["third", false],
    ]);
  } finally {
    pane.stop();
  }
});

test("a failed refocus read is retried only while the pane is visible", async () => {
  await using pane = await livePane((call) => call === 2);
  try {
    pane.show("first");
    await pane.advance(0);
    pane.setForeground(false);
    pane.setForeground(true);
    await pane.advance(0);
    pane.setForeground(false);
    await pane.advance(30_000);
    expect(pane.sent).toHaveLength(2);
    pane.setForeground(true);
    expect(pane.sent[2]).toMatchObject({ viewing: true, renewal: false });
  } finally {
    pane.stop();
  }
});

test("blur lets the connection go at once without a request; focus reads and holds again", async () => {
  await using pane = await livePane();
  try {
    pane.show("first");
    await pane.advance(1_000);
    pane.setForeground(false);
    expect(pane.holds).toEqual([true, false]);
    pane.setForeground(true);
    await pane.advance(0);
    expect(pane.sent.map(({ viewing, renewal }) => [viewing, renewal])).toEqual([
      [true, false],
      [true, false],
    ]);
    expect(pane.holds).toEqual([true, false, true]);
  } finally {
    pane.stop();
  }
});

test("when the connection drops the pane renews at once and every 30 s, and once when it returns", async () => {
  await using pane = await livePane();
  try {
    pane.show("first");
    await pane.advance(10_000);
    pane.setLive(false);
    await pane.advance(60_000);
    pane.setLive(true);
    await pane.advance(60_000);
    expect(pane.sent.map(({ at }) => Math.round(at / 1000))).toEqual([0, 10, 30, 60, 70]);
  } finally {
    pane.stop();
  }
});

test("signing out sends no read: neither a renewal as the socket ends nor one to end the lease", async () => {
  await using pane = await livePane();
  pane.show("first");
  await pane.advance(10_000);
  pane.close();
  await pane.advance(40_000);
  pane.stop();
  await pane.advance(0);
  expect(pane.sent.map(({ viewing, renewal }) => [viewing, renewal])).toEqual([[true, false]]);
  expect(pane.holds).toEqual([true, false]);
});
