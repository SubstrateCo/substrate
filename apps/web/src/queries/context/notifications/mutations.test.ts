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
  applyPendingNotificationReads,
  applyPendingNotificationUnread,
  notificationGroupEventsOptions,
  notificationGroupsOptions,
  notificationUnreadOptions,
  type NotificationEvent,
  type NotificationGroup,
} from "./groups";
import {
  markAllNotificationsReadOptions,
  pendingNotificationReads,
  readRecordNotificationsOptions,
  setNotificationReadOptions,
} from "./mutations";
import { expect, test, vi } from "bun:test";

const cursor = JSON.stringify({
  at: "2026-11-10T10:00:00.000001Z",
  id: "01000000-0000-7000-8000-000000000001",
});

function group(
  overrides: Partial<
    Pick<NotificationGroup, "groupKey" | "unreadCount" | "readAt" | "newestCursor" | "count">
  > = {},
): NotificationGroup {
  return {
    id: "event",
    kind: "reply",
    readAt: null,
    createdAt: "2026-11-10T10:00:00.000Z",
    actorName: "Maya",
    actorImage: null,
    actorAvatar: null,
    actorProvider: null,
    alert: true,
    title: "New thread reply",
    entityId: null,
    entityType: null,
    location: null,
    conversationId: "conversation",
    messageId: "message",
    threadId: "root",
    source: { kind: "channel", name: "Launch", private: true },
    excerpt: "Ready to go",
    change: null,
    groupKey: "thread:one",
    count: 3,
    unreadCount: 2,
    otherActorCount: 1,
    mixedKinds: false,
    newestCursor: cursor,
    ...overrides,
  };
}

test("a redundant live read never cancels in-flight realtime refreshes for dot, group lists, or events", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected", health: "fresh" });
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const initialGroup = group({ groupKey: "thread:last" });
  const refreshedGroup = group({
    groupKey: "thread:last",
    unreadCount: 0,
    readAt: "2026-11-10T10:05:00.000Z",
  });
  const initialEvent: NotificationEvent = { ...initialGroup, eventCursor: cursor };
  const refreshedEvent: NotificationEvent = { ...refreshedGroup, eventCursor: cursor };
  const dotResponse = Promise.withResolvers<{ unread: boolean }>();
  const groupsResponse = Promise.withResolvers<{
    items: NotificationGroup[];
    nextCursor: string | null;
  }>();
  const eventsResponse = Promise.withResolvers<{
    items: NotificationEvent[];
    nextCursor: string | null;
  }>();
  let dotSignal: AbortSignal | undefined;
  let groupsSignal: AbortSignal | undefined;
  let eventsSignal: AbortSignal | undefined;
  const dot = new QueryObserver(client, {
    ...notificationUnreadOptions("org"),
    initialData: { unread: true },
    staleTime: Infinity,
    queryFn: ({ signal }) => {
      dotSignal = signal;
      return dotResponse.promise;
    },
  });
  const groups = new InfiniteQueryObserver(client, {
    ...notificationGroupsOptions("org", "all"),
    initialData: { pages: [{ items: [initialGroup], nextCursor: null }], pageParams: [undefined] },
    staleTime: Infinity,
    queryFn: ({ signal }) => {
      groupsSignal = signal;
      return groupsResponse.promise;
    },
  });
  const events = new InfiniteQueryObserver(client, {
    ...notificationGroupEventsOptions("org", "thread:last"),
    initialData: { pages: [{ items: [initialEvent], nextCursor: null }], pageParams: [undefined] },
    staleTime: Infinity,
    queryFn: ({ signal }) => {
      eventsSignal = signal;
      return eventsResponse.promise;
    },
  });
  const stopDot = dot.subscribe(() => {});
  const stopGroups = groups.subscribe(() => {});
  const stopEvents = events.subscribe(() => {});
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
    expect(groups.getCurrentResult().isFetching).toBe(true);
    expect(events.getCurrentResult().isFetching).toBe(true);
    await new MutationObserver(
      client,
      setNotificationReadOptions(client, "org", async () => null),
    ).mutate({ groupKey: "thread:last", through: cursor, read: true });
    expect(dotSignal?.aborted).toBe(false);
    expect(groupsSignal?.aborted).toBe(false);
    expect(eventsSignal?.aborted).toBe(false);
    dotResponse.resolve({ unread: false });
    groupsResponse.resolve({ items: [refreshedGroup], nextCursor: null });
    eventsResponse.resolve({ items: [refreshedEvent], nextCursor: null });
    await advanceTimersAsync(0);
    expect(dot.getCurrentResult().data).toEqual({ unread: false });
    expect(groups.getCurrentResult().data?.pages[0]?.items[0]).toEqual(refreshedGroup);
    expect(events.getCurrentResult().data?.pages[0]?.items[0]).toEqual(refreshedEvent);
  } finally {
    dotResponse.resolve({ unread: false });
    groupsResponse.resolve({ items: [refreshedGroup], nextCursor: null });
    eventsResponse.resolve({ items: [refreshedEvent], nextCursor: null });
    stopDot();
    stopGroups();
    stopEvents();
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
    const options = setNotificationReadOptions(client, "org", async () => {
      serverUnread = false;
      return null;
    });
    await new MutationObserver(client, options).mutate({
      groupKey: "thread:last",
      through: cursor,
      read: true,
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

test("without realtime a thread read or bulk read reconciles the message badge only for its workspace", async () => {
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
    const groupMutation = new MutationObserver(
      client,
      setNotificationReadOptions(client, "org", async () => null),
    );
    const bulkMutation = new MutationObserver(
      client,
      markAllNotificationsReadOptions(client, "org", async () => null),
    );
    const through = JSON.stringify({ at: "2026-11-10T10:00:00.000001Z", id: crypto.randomUUID() });
    await groupMutation.mutate({ groupKey: `entity:${crypto.randomUUID()}`, through, read: true });
    expect(reads).toBe(0);
    await groupMutation.mutate({ groupKey: `thread:${crypto.randomUUID()}`, through, read: false });
    expect(reads).toBe(0);
    await groupMutation.mutate({ groupKey: `thread:${crypto.randomUUID()}`, through, read: true });
    expect(reads).toBe(1);
    await bulkMutation.mutate();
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
      markAllNotificationsReadOptions(client, "org", async () => null),
    ).mutate();
    expect(dot.getCurrentResult().data).toEqual({ unread: true });
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a failed bulk read leaves the unread cache untouched and clears the pending overlay", async () => {
  const client = new QueryClient();
  const dotKey = notificationUnreadOptions("org").queryKey;
  client.setQueryData(dotKey, { unread: true });
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<null>();
  try {
    const mutation = new MutationObserver(
      client,
      markAllNotificationsReadOptions(client, "org", () => {
        started.resolve();
        return response.promise;
      }),
    );
    const write = mutation.mutate();
    await started.promise;
    expect(client.getQueryData(dotKey)).toEqual({ unread: true });
    expect(applyPendingNotificationUnread(true, pendingNotificationReads(client, "org"))).toBe(
      false,
    );
    response.reject(new Error("Offline"));
    const error = await write.catch((err: Error) => err);
    expect(error).toMatchObject({ message: "Offline" });
    expect(pendingNotificationReads(client, "org")).toEqual([]);
    expect(applyPendingNotificationUnread(true, pendingNotificationReads(client, "org"))).toBe(
      true,
    );
    expect(client.getQueryData(dotKey)).toEqual({ unread: true });
  } finally {
    client.clear();
  }
});

test("a bulk read refreshes workspace badges and only the viewer's summary and workspace Focus", () =>
  expectInvalidates(
    (client) =>
      new MutationObserver(
        client,
        markAllNotificationsReadOptions(client, "org", async () => null, "viewer"),
      ).mutate(),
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
    const mutation = new MutationObserver(
      client,
      setNotificationReadOptions(
        client,
        "org",
        () => {
          started.resolve();
          return response.promise;
        },
        "viewer",
      ),
    );
    const unmount = mutation.subscribe(() => {});
    try {
      const write = mutation.mutate({ groupKey: "thread:last", through: cursor, read: true });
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

for (const kind of ["all", "group"] as const) {
  test(`while realtime is live, a notification ${kind === "all" ? "bulk read" : "read toggle"} leaves the refresh to its echo, so each loaded page is read once`, async () => {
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
    try {
      await feed.refetch();
      await feed.fetchNextPage();
      pageReads = 0;
      const write =
        kind === "all"
          ? new MutationObserver(
              client,
              markAllNotificationsReadOptions(client, "org", async () => null),
            ).mutate()
          : new MutationObserver(
              client,
              setNotificationReadOptions(client, "org", async () => null),
            ).mutate({ groupKey: "thread:last", through: cursor, read: true });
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
  test(`the read toggle (${read ? "read" : "unread"}) overlays pending state without mutating cache and reverts on failure`, async () => {
    const client = new QueryClient();
    const initial = group({
      unreadCount: read ? 2 : 0,
      readAt: read ? null : "2026-11-10T11:00:00.000Z",
    });
    const feedKey = notificationGroupsOptions("org", "all").queryKey;
    const dotKey = notificationUnreadOptions("org").queryKey;
    client.setQueryData(feedKey, {
      pages: [{ items: [initial], nextCursor: null }],
      pageParams: [undefined],
    });
    client.setQueryData(dotKey, { unread: false });
    const cached = () => client.getQueryData(feedKey)!.pages[0]!.items[0]!;
    const displayed = () =>
      applyPendingNotificationReads(
        client.getQueryData(feedKey)!.pages[0]!.items,
        pendingNotificationReads(client, "org"),
        "all",
      )[0]!;
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<null>();
    try {
      const write = new MutationObserver(
        client,
        setNotificationReadOptions(client, "org", () => {
          started.resolve();
          return response.promise;
        }),
      ).mutate({ groupKey: initial.groupKey, through: cursor, read });
      await started.promise;
      // Pending overlay reflects the target state immediately while the raw cache stays untouched.
      expect(displayed().unreadCount).toBe(read ? 0 : 3);
      expect(cached()).toMatchObject({ unreadCount: initial.unreadCount, readAt: initial.readAt });
      expect(
        applyPendingNotificationUnread(
          !!client.getQueryData(dotKey)?.unread,
          pendingNotificationReads(client, "org"),
        ),
      ).toBe(!read);
      response.reject(new Error("Rejected"));
      await write.catch(() => {});
      expect(displayed()).toMatchObject({
        unreadCount: initial.unreadCount,
        readAt: initial.readAt,
      });
      expect(cached()).toMatchObject({ unreadCount: initial.unreadCount, readAt: initial.readAt });
    } finally {
      client.clear();
    }
  });
}
