import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  InfiniteQueryObserver,
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { testRealtimeCache } from "../../realtime/test-support";
import { expectInvalidates } from "../../test-support";
import {
  notificationGroupsOptions,
  notificationUnreadOptions,
  type NotificationGroup,
} from "./groups";
import {
  readNotificationsOptions,
  readRecordNotificationsOptions,
  setNotificationReadOptions,
} from "./mutations";
import { expect, test, vi } from "bun:test";

test("a redundant read lets the previous realtime hint clear the unread dot", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected", health: "fresh" });
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const response = Promise.withResolvers<{ unread: boolean }>();
  const dot = new QueryObserver(client, {
    ...notificationUnreadOptions("org"),
    initialData: { unread: true },
    staleTime: Infinity,
    queryFn: () => response.promise,
  });
  const stop = dot.subscribe(() => {});
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "notifications",
      scope: "read",
    });
    await advanceTimersAsync(10);
    expect(dot.getCurrentResult().isFetching).toBe(true);
    await new MutationObserver(client, {
      ...setNotificationReadOptions(client, "org"),
      mutationFn: async () => null,
    }).mutate({ groupKey: "thread:last", through: "cursor", read: true });
    response.resolve({ unread: false });
    await advanceTimersAsync(0);
    expect(dot.getCurrentResult().data).toEqual({ unread: false });
  } finally {
    response.resolve({ unread: false });
    stop();
    cache.dispose();
    connection.close();
    client.clear();
    vi.useRealTimers();
  }
});

test("a committed group read asks the server for the dot again instead of waiting for a realtime hint", async () => {
  const client = new QueryClient();
  const reads: boolean[] = [];
  let serverUnread = true;
  const dot = new QueryObserver(client, {
    ...notificationUnreadOptions("org"),
    queryFn: async () => {
      reads.push(serverUnread);
      return { unread: serverUnread };
    },
    staleTime: Infinity,
  });
  const unsubscribe = dot.subscribe(() => {});
  try {
    await dot.refetch();
    expect(dot.getCurrentResult().data).toEqual({ unread: true });
    const options = readNotificationsOptions(client, "org", {
      markGroupRead: async () => {
        serverUnread = false;
        return null;
      },
      markAllRead: async () => null,
    });
    await new MutationObserver(client, options).mutate({
      groupKey: "thread:last",
      through: JSON.stringify({ at: "2026-11-10T10:00:00.000001Z", id: "event" }),
    });
    expect(reads).toEqual([true, false]);
    expect(dot.getCurrentResult().data).toEqual({ unread: false });
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("without realtime opening a record refreshes notifications and the original viewer's attention", () =>
  expectInvalidates(
    (client) => {
      client.setQueryData(queryKeys.session, { user: { id: "viewer" } });
      return new MutationObserver(client, {
        ...readRecordNotificationsOptions(client),
        mutationFn: async () => {
          client.setQueryData(queryKeys.session, { user: { id: "next" } });
          return null;
        },
      }).mutate({ organizationId: "org", entityId: "task" });
    },
    [
      queryKeys.notificationUnread("org"),
      queryKeys.notificationGroups("org", "unread"),
      queryKeys.attention("viewer"),
      queryKeys.attentionFocus("viewer", "org"),
    ],
    [
      queryKeys.notificationUnread("other"),
      queryKeys.messageUnread("org"),
      queryKeys.attentionFocus("viewer", "other"),
      queryKeys.attention("next"),
    ],
  ));

test("without realtime a thread read reconciles the message badge only for its workspace", async () => {
  const client = new QueryClient();
  const key = queryKeys.messageUnread("org");
  const other = queryKeys.messageUnread("other");
  client.setQueryData(other, ["untouched"]);
  const follow = vi.fn(async () => ({ following: true, explicit: true }));
  const stopFollowing = new QueryObserver(client, {
    queryKey: queryKeys.threadFollowing("org", "chat", "root"),
    initialData: { following: true, explicit: true },
    staleTime: Infinity,
    queryFn: follow,
  }).subscribe(() => {});
  let reads = 0;
  const load = async () => {
    reads++;
    return [];
  };
  const stop = new QueryObserver(client, {
    queryKey: key,
    initialData: ["thread"],
    staleTime: Infinity,
    queryFn: load,
  }).subscribe(() => {});
  try {
    const mutation = new MutationObserver(
      client,
      readNotificationsOptions(client, "org", {
        markGroupRead: async () => null,
        markAllRead: async () => null,
      }),
    );
    const through = JSON.stringify({ at: "2026-11-10T10:00:00.000001Z", id: crypto.randomUUID() });
    await mutation.mutate({ groupKey: `entity:${crypto.randomUUID()}`, through });
    expect(reads).toBe(0);
    await mutation.mutate({ groupKey: `thread:${crypto.randomUUID()}`, through });
    expect(reads).toBe(1);
    await mutation.mutate(null);
    expect(reads).toBe(2);
    expect(client.getQueryData(key)).toEqual([]);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(follow).not.toHaveBeenCalled();
  } finally {
    stopFollowing();
    stop();
    client.clear();
  }
});

test("mark all reconciles the unread dot with notifications arriving during the request", async () => {
  const client = new QueryClient();
  const dot = new QueryObserver(client, {
    ...notificationUnreadOptions("org"),
    queryFn: async () => ({ unread: true }),
    staleTime: Infinity,
  });
  const unsubscribe = dot.subscribe(() => {});
  try {
    await dot.refetch();
    await new MutationObserver(
      client,
      readNotificationsOptions(client, "org", {
        markGroupRead: async () => null,
        markAllRead: async () => null,
      }),
    ).mutate(null);
    expect(dot.getCurrentResult().data).toEqual({ unread: true });
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a failed bulk read restores the unread indicator from the server", async () => {
  const client = new QueryClient();
  const dot = new QueryObserver(client, {
    ...notificationUnreadOptions("org"),
    queryFn: async () => ({ unread: true }),
    staleTime: Infinity,
  });
  const unsubscribe = dot.subscribe(() => {});
  try {
    await dot.refetch();
    const mutation = new MutationObserver(
      client,
      readNotificationsOptions(client, "org", {
        markGroupRead: async () => null,
        markAllRead: async () => {
          throw new Error("Offline");
        },
      }),
    );
    const error = await mutation.mutate(null).catch((error: Error) => error);
    expect(error).toMatchObject({ message: "Offline" });
    expect(dot.getCurrentResult().data).toEqual({ unread: true });
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a bulk read refreshes workspace badges and only the viewer's summary and workspace Focus", () =>
  expectInvalidates(
    (client) =>
      new MutationObserver(
        client,
        readNotificationsOptions(
          client,
          "org",
          {
            markGroupRead: async () => null,
            markAllRead: async () => null,
          },
          "viewer",
        ),
      ).mutate(null),
    [
      queryKeys.notificationUnread("org"),
      queryKeys.notifications("org"),
      queryKeys.messageUnread("org"),
      queryKeys.attention("viewer"),
      queryKeys.attentionFocus("viewer", "org"),
    ],
    [
      queryKeys.messageUnread("other"),
      queryKeys.notificationUnread("other"),
      queryKeys.attentionFocus("viewer", "other"),
      queryKeys.attention("other"),
      queryKeys.attentionFocus("other", "org"),
    ],
  ));

for (const liveAtSettlement of [false, true]) {
  test(`a read after Inbox unmount uses settlement health (live: ${liveAtSettlement})`, async () => {
    const client = new QueryClient();
    const connection = realtimeHealth.open("org");
    const connect = () => connection.update({ socket: "connected", health: "fresh" });
    if (!liveAtSettlement) connect();
    const summary = queryKeys.attention("viewer");
    const focus = queryKeys.attentionFocus("viewer", "org");
    client.setQueryData(summary, { count: 1 });
    client.setQueryData(focus, { updates: ["unread"] });
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<null>();
    const mutation = new MutationObserver(client, {
      ...setNotificationReadOptions(client, "org", "viewer"),
      mutationFn: () => {
        started.resolve();
        return response.promise;
      },
    });
    const unmount = mutation.subscribe(() => {});
    try {
      const write = mutation.mutate({ groupKey: "thread:last", through: "cursor", read: true });
      await started.promise;
      unmount();
      if (liveAtSettlement) connect();
      else connection.close();
      response.resolve(null);
      await write;
      expect(client.getQueryState(summary)?.isInvalidated).toBe(!liveAtSettlement);
      expect(client.getQueryState(focus)?.isInvalidated).toBe(!liveAtSettlement);
    } finally {
      connection.close();
      client.clear();
    }
  });
}

for (const kind of ["read", "set"] as const) {
  test(`while realtime is live, a notification ${kind === "read" ? "read" : "read toggle"} leaves the refresh to its echo, so each loaded page is read once`, async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const connection = realtimeHealth.open("org");
    connection.update({ socket: "connected", health: "fresh" });
    const cache = testRealtimeCache(client, { batchMs: 5 });
    let pageReads = 0;
    const feed = new InfiniteQueryObserver(client, {
      ...notificationGroupsOptions("org", "all"),
      queryFn: async ({ pageParam }) => {
        pageReads++;
        return { items: [], nextCursor: pageParam ? null : "second" };
      },
      staleTime: Infinity,
    });
    const unsubscribe = feed.subscribe(() => {});
    const through = JSON.stringify({ at: "2026-11-10T10:00:00.000001Z", id: "event" });
    try {
      await feed.refetch();
      await feed.fetchNextPage();
      pageReads = 0;
      const write =
        kind === "read"
          ? new MutationObserver(
              client,
              readNotificationsOptions(client, "org", {
                markGroupRead: async () => null,
                markAllRead: async () => null,
              }),
            ).mutate({ groupKey: "thread:last", through })
          : new MutationObserver(client, {
              ...setNotificationReadOptions(client, "org"),
              mutationFn: async () => null,
            }).mutate({ groupKey: "thread:last", through, read: true });
      await write;
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "notifications",
        scope: "read",
      });
      await advanceTimersAsync(25);
      expect(pageReads).toBe(2);
    } finally {
      cache.dispose();
      connection.close();
      unsubscribe();
      client.clear();
      vi.useRealTimers();
    }
  });
}

for (const read of [true, false]) {
  test(`the read toggle (${read ? "read" : "unread"}) flips the group at once and a failed write restores it`, async () => {
    const client = new QueryClient();
    const through = JSON.stringify({
      at: "2026-11-10T10:00:00.000001Z",
      id: "01000000-0000-7000-8000-000000000001",
    });
    const group = {
      groupKey: "thread:one",
      newestCursor: through,
      count: 3,
      unreadCount: read ? 2 : 0,
      readAt: read ? null : "2026-11-10T11:00:00.000Z",
    } satisfies Pick<
      NotificationGroup,
      "groupKey" | "newestCursor" | "count" | "unreadCount" | "readAt"
    >;
    // The untyped key lets the feed hold only the fields the toggle reads and writes.
    const feedKey: readonly unknown[] = notificationGroupsOptions("org", "all").queryKey;
    client.setQueryData(feedKey, {
      pages: [{ items: [group], nextCursor: null }],
      pageParams: [undefined],
    });
    client.setQueryData(notificationUnreadOptions("org").queryKey, { unread: false });
    const shown = () =>
      // SAFETY: the test wrote this feed above with one page of one group.
      (client.getQueryData(feedKey) as { pages: { items: (typeof group)[] }[] }).pages[0]!
        .items[0]!;
    const response = Promise.withResolvers<null>();
    try {
      const write = new MutationObserver(client, {
        ...setNotificationReadOptions(client, "org"),
        mutationFn: () => response.promise,
      }).mutate({ groupKey: group.groupKey, through, read });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shown().unreadCount).toBe(read ? 0 : 3);
      if (!read)
        expect(client.getQueryData(notificationUnreadOptions("org").queryKey)).toEqual({
          unread: true,
        });
      response.reject(new Error("Rejected"));
      await write.catch(() => {});
      expect(shown()).toMatchObject({ unreadCount: group.unreadCount, readAt: group.readAt });
    } finally {
      client.clear();
    }
  });
}
