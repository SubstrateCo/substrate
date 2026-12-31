import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { realtimeHealth } from "../../realtime/health";
import { notificationGroupsOptions, notificationUnreadOptions } from "./groups";
import { readNotificationsOptions, setNotificationReadOptions } from "./mutations";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = {
  op: "toggle" | "fail" | "arrival" | "clear" | "markUnread" | "liveRead" | "liveToggle";
};
const dot = notificationUnreadOptions("org").queryKey;
const groupKey = "thread:00000000-0000-4000-8000-000000000001";
const key: QueryKey = notificationGroupsOptions("org", "all").queryKey;

function feed(version: number) {
  const newestCursor = JSON.stringify({
    at: new Date(1700000000000 + version).toISOString(),
    id: "00000000-0000-4000-8000-000000000002",
  });
  const group = { groupKey, newestCursor, count: version, unreadCount: version, readAt: null };
  return { pages: [{ items: [group], nextCursor: null }], pageParams: [undefined] };
}

function open() {
  const client = new QueryClient();
  let version = 1;
  let visible = true;
  let expected = version;
  let previous = version;
  let expectedDot: boolean | null = null;
  let previousDot: boolean | null = null;
  let fail: (() => Promise<void>) | undefined;
  client.setQueryData(key, feed(version));
  return {
    async act({ op }: Action) {
      const through = feed(version).pages[0]!.items[0]!.newestCursor;
      if (op === "liveRead" || op === "liveToggle") {
        // Another device cleared the last group. Our redundant read sends no second hint.
        const connection = realtimeHealth.open("org");
        connection.update({ socket: "connected", health: "fresh" });
        const response = Promise.withResolvers<{ unread: boolean }>();
        const observer = new QueryObserver(client, {
          ...notificationUnreadOptions("org"),
          queryFn: () => response.promise,
        });
        const refresh = observer.refetch();
        try {
          if (op === "liveRead") {
            await new MutationObserver(client, {
              ...readNotificationsOptions(client, "org"),
              mutationFn: async () => null,
            }).mutate({ groupKey, through });
          } else {
            await new MutationObserver(client, {
              ...setNotificationReadOptions(client, "org"),
              mutationFn: async () => null,
            }).mutate({ groupKey, through, read: true });
          }
        } finally {
          response.resolve({ unread: false });
          await refresh;
          connection.close();
        }
        expected = 0;
        expectedDot = false;
      } else if (op === "toggle" || op === "markUnread") {
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<null>();
        const mutation = new MutationObserver(client, {
          ...setNotificationReadOptions(client, "org"),
          mutationFn: () => {
            started.resolve();
            return response.promise;
          },
        });
        const read = op === "toggle";
        const write = mutation.mutate({ groupKey, through, read });
        await started.promise;
        previousDot = expectedDot;
        previous = expected;
        expected = read ? 0 : version;
        if (!read) expectedDot = true;
        fail = async () => {
          response.reject(new Error("Offline"));
          await write.catch(() => {});
        };
      } else if (op === "arrival") {
        client.setQueryData(dot, { unread: true });
        expectedDot = previousDot = true;
        client.setQueryData(key, feed(++version));
        expected = previous = version;
        visible = true;
      } else if (op === "clear") {
        client.removeQueries({ queryKey: dot });
        expectedDot = previousDot = null;
        client.removeQueries({ queryKey: key });
        visible = false;
      } else {
        await fail!();
        expectedDot = previousDot;
        fail = undefined;
        expected = previous;
      }
      return null;
    },
    observe() {
      const row = client.getQueryData<ReturnType<typeof feed>>(key)?.pages[0]?.items[0];
      return {
        pending: !!fail,
        expectedDot,
        dot: client.getQueryData(dot)?.unread ?? null,
        visible,
        version,
        expected,
        count: row?.count ?? null,
        unread: row?.unreadCount ?? null,
      };
    },
    async close() {
      await fail?.();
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
  id: "notification-read-rollback",
  hosts: { inbox },
  state: () => null,
  maxSteps: 12,
  choices(w) {
    const { visible, pending } = w.snapshots.inbox;
    const actions = [choice<Action>({ op: "arrival" })];
    if (visible) actions.push(choice<Action>({ op: "clear" }));
    if (visible && !pending) actions.push(choice<Action>({ op: "markUnread" }, 3));
    if (visible && !pending && w.snapshots.inbox.expectedDot) {
      actions.push(choice<Action>({ op: "liveRead" }), choice<Action>({ op: "liveToggle" }));
    }
    if (pending || visible) actions.push(choice<Action>({ op: pending ? "fail" : "toggle" }, 3));
    return actions;
  },
  act(w, action) {
    w.hosts.inbox.send(action);
  },
  check(w) {
    const { visible, version, expected, count, unread } = w.snapshots.inbox;
    assert(
      w.snapshots.inbox.dot === w.snapshots.inbox.expectedDot,
      "unread-dot",
      `Expected unread dot ${w.snapshots.inbox.expectedDot}, got ${w.snapshots.inbox.dot}`,
    );
    assert(
      count === (visible ? version : null),
      "latest-feed",
      `Expected ${visible ? version : "removed"}, got ${count}`,
    );
    assert(
      unread === (visible ? expected : null),
      "unread-count",
      `Expected ${expected}, got ${unread}`,
    );
  },
});
