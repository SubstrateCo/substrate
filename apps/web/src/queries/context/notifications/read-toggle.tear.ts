import {
  InfiniteQueryObserver,
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

import { realtimeHealth } from "../../realtime/health";
import {
  applyPendingNotificationReads,
  applyPendingNotificationUnread,
  notificationGroupsOptions,
  notificationUnreadOptions,
  type NotificationGroup,
  type PendingNotificationRead,
} from "./groups";
import {
  markAllNotificationsReadOptions,
  pendingNotificationReads,
  setNotificationReadOptions,
} from "./mutations";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = {
  op:
    | "toggle"
    | "markUnread"
    | "markAll"
    | "succeed"
    | "fail"
    | "arrival"
    | "clear"
    | "liveRefresh";
};

const dotKey = notificationUnreadOptions("org").queryKey;
const listKey = notificationGroupsOptions("org", "all").queryKey;
const groupKey = "thread:00000000-0000-4000-8000-000000000001";

function cursorFor(version: number) {
  return JSON.stringify({
    at: new Date(1700000000000 + version).toISOString(),
    id: "00000000-0000-4000-8000-000000000002",
  });
}

function groupFor(
  version: number,
  unreadCount = version,
  readAt: string | null = null,
): NotificationGroup {
  return {
    id: `event-${version}`,
    kind: "reply",
    readAt,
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
    groupKey,
    count: version,
    unreadCount,
    otherActorCount: 0,
    mixedKinds: false,
    newestCursor: cursorFor(version),
  };
}

function feed(version: number, unreadCount = version, readAt: string | null = null) {
  return {
    pages: [{ items: [groupFor(version, unreadCount, readAt)], nextCursor: null }],
    pageParams: [undefined],
  };
}

type PendingOp = {
  entry: PendingNotificationRead;
  versionAtSend: number;
  succeed: () => Promise<void>;
  fail: () => Promise<void>;
};

function open() {
  const client = new QueryClient();
  let version = 1;
  let visible = true;
  let cachedUnread = version;
  let cachedDot: boolean | null = null;
  let liveRefreshAborted = false;
  const pendingOps: PendingOp[] = [];
  client.setQueryData(listKey, feed(version));

  return {
    async act({ op }: Action) {
      const through = cursorFor(version);
      if (op === "liveRefresh") {
        // Another device cleared the last group while our list and dot refreshes are in flight.
        const connection = realtimeHealth.open("org");
        connection.update({ socket: "connected", health: "fresh" });
        const dotResponse = Promise.withResolvers<{ unread: boolean }>();
        const listResponse = Promise.withResolvers<{
          items: NotificationGroup[];
          nextCursor: string | null;
        }>();
        let dotSignal: AbortSignal | undefined;
        let listSignal: AbortSignal | undefined;
        const dotObserver = new QueryObserver(client, {
          ...notificationUnreadOptions("org"),
          queryFn: ({ signal }) => {
            dotSignal = signal;
            return dotResponse.promise;
          },
        });
        const listObserver = new InfiniteQueryObserver(client, {
          ...notificationGroupsOptions("org", "all"),
          queryFn: ({ signal }) => {
            listSignal = signal;
            return listResponse.promise;
          },
        });
        const stopDot = dotObserver.subscribe(() => {});
        const stopList = listObserver.subscribe(() => {});
        const dotRefresh = dotObserver.refetch();
        const listRefresh = listObserver.refetch();
        try {
          await new MutationObserver(
            client,
            setNotificationReadOptions(client, "org", async () => null),
          ).mutate({ groupKey, through, read: true });
          if (dotSignal?.aborted || listSignal?.aborted) liveRefreshAborted = true;
        } finally {
          dotResponse.resolve({ unread: false });
          listResponse.resolve({
            items: [groupFor(version, 0, "2026-11-10T10:05:00.000Z")],
            nextCursor: null,
          });
          await Promise.all([dotRefresh, listRefresh]);
          stopDot();
          stopList();
          connection.close();
        }
        visible = true;
        cachedUnread = 0;
        cachedDot = false;
      } else if (op === "toggle" || op === "markUnread") {
        const read = op === "toggle";
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<null>();
        const mutation = new MutationObserver(
          client,
          setNotificationReadOptions(client, "org", () => {
            started.resolve();
            return response.promise;
          }),
        );
        const write = mutation.mutate({ groupKey, through, read });
        await started.promise;
        pendingOps.push({
          entry: { groupKey, through, read },
          versionAtSend: version,
          succeed: async () => {
            response.resolve(null);
            await write;
          },
          fail: async () => {
            response.reject(new Error("Offline"));
            await write.catch(() => {});
          },
        });
      } else if (op === "markAll") {
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<null>();
        const mutation = new MutationObserver(
          client,
          markAllNotificationsReadOptions(client, "org", () => {
            started.resolve();
            return response.promise;
          }),
        );
        const write = mutation.mutate();
        await started.promise;
        pendingOps.push({
          entry: { all: true },
          versionAtSend: version,
          succeed: async () => {
            response.resolve(null);
            await write;
          },
          fail: async () => {
            response.reject(new Error("Offline"));
            await write.catch(() => {});
          },
        });
      } else if (op === "succeed") {
        const next = pendingOps.shift()!;
        await next.succeed();
        if ("all" in next.entry) {
          if (visible) cachedUnread = 0;
          cachedDot = false;
        } else {
          if (visible && version <= next.versionAtSend)
            cachedUnread = next.entry.read ? 0 : version;
          if (!next.entry.read) cachedDot = true;
        }
      } else if (op === "fail") {
        const next = pendingOps.shift()!;
        await next.fail();
      } else if (op === "arrival") {
        client.setQueryData(dotKey, { unread: true });
        cachedDot = true;
        client.setQueryData(listKey, feed(++version));
        cachedUnread = version;
        visible = true;
      } else {
        client.removeQueries({ queryKey: dotKey });
        cachedDot = null;
        client.removeQueries({ queryKey: listKey });
        visible = false;
      }
      return null;
    },
    observe() {
      const rawRow = client.getQueryData(listKey)?.pages[0]?.items[0];
      const rawDot = client.getQueryData(dotKey)?.unread ?? null;
      const pending = pendingNotificationReads(client, "org");
      const displayedRow = rawRow
        ? applyPendingNotificationReads([rawRow], pending, "all")[0]
        : undefined;
      const displayedDot = applyPendingNotificationUnread(Boolean(rawDot), pending);
      let expectedDisplayedUnread = cachedUnread;
      let expectedDisplayedDot = Boolean(cachedDot);
      for (const op of pendingOps) {
        if ("all" in op.entry) {
          expectedDisplayedUnread = 0;
          expectedDisplayedDot = false;
        } else {
          if (version <= op.versionAtSend) expectedDisplayedUnread = op.entry.read ? 0 : version;
          if (!op.entry.read) expectedDisplayedDot = true;
        }
      }
      return {
        pendingCount: pendingOps.length,
        visible,
        version,
        expectedCachedDot: cachedDot,
        rawDot,
        expectedCachedUnread: cachedUnread,
        rawCount: rawRow?.count ?? null,
        rawUnread: rawRow?.unreadCount ?? null,
        expectedDisplayedUnread,
        displayedUnread: displayedRow?.unreadCount ?? null,
        expectedDisplayedDot,
        displayedDot,
        liveRefreshAborted,
      };
    },
    async close() {
      while (pendingOps.length) await pendingOps.shift()!.fail();
      client.clear();
    },
  };
}

type App = ReturnType<typeof open>;
const inbox = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, null, { inbox: typeof inbox }>({
  id: "notification-read-overlay",
  hosts: { inbox },
  state: () => null,
  maxSteps: 14,
  choices(w) {
    const { visible, pendingCount } = w.snapshots.inbox;
    const actions = [choice<Action>({ op: "arrival" })];
    if (visible) actions.push(choice<Action>({ op: "clear" }));
    if (pendingCount < 2) {
      actions.push(choice<Action>({ op: "markAll" }, 2));
      if (visible) {
        actions.push(choice<Action>({ op: "toggle" }, 3), choice<Action>({ op: "markUnread" }, 3));
      }
    }
    if (pendingCount > 0) {
      actions.push(choice<Action>({ op: "succeed" }, 3), choice<Action>({ op: "fail" }, 3));
    }
    if (visible && pendingCount === 0) {
      actions.push(choice<Action>({ op: "liveRefresh" }, 2));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.inbox.send(action);
  },
  check(w) {
    const snap = w.snapshots.inbox;
    assert(
      snap.rawDot === snap.expectedCachedDot,
      "cached-dot",
      `Expected cached dot ${snap.expectedCachedDot}, got ${snap.rawDot}`,
    );
    assert(
      snap.rawCount === (snap.visible ? snap.version : null),
      "latest-feed",
      `Expected ${snap.visible ? snap.version : "removed"}, got ${snap.rawCount}`,
    );
    assert(
      snap.rawUnread === (snap.visible ? snap.expectedCachedUnread : null),
      "cached-unread",
      `Expected cached unread ${snap.expectedCachedUnread}, got ${snap.rawUnread}`,
    );
    assert(
      snap.displayedUnread === (snap.visible ? snap.expectedDisplayedUnread : null),
      "displayed-unread",
      `Expected displayed unread ${snap.expectedDisplayedUnread}, got ${snap.displayedUnread}`,
    );
    assert(
      snap.displayedDot === snap.expectedDisplayedDot,
      "displayed-dot",
      `Expected displayed dot ${snap.expectedDisplayedDot}, got ${snap.displayedDot}`,
    );
    assert(
      !snap.liveRefreshAborted,
      "live-refresh-preserved",
      "Expected in-flight live refreshes not to be canceled by redundant reads",
    );
  },
});
