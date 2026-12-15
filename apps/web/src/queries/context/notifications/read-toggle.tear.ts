import { MutationObserver, QueryClient, type QueryKey } from "@tanstack/react-query";

import { notificationGroupsOptions } from "./groups";
import { setNotificationReadOptions } from "./mutations";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "toggle" | "fail" | "arrival" | "clear" };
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
  let toggled: number | undefined;
  let fail: (() => Promise<void>) | undefined;
  client.setQueryData(key, feed(version));
  return {
    async act({ op }: Action) {
      if (op === "toggle") {
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<null>();
        const mutation = new MutationObserver(client, {
          ...setNotificationReadOptions(client, "org"),
          mutationFn: () => {
            started.resolve();
            return response.promise;
          },
        });
        const through = feed(version).pages[0]!.items[0]!.newestCursor;
        const write = mutation.mutate({ groupKey, through, read: true });
        await started.promise;
        toggled = version;
        fail = async () => {
          response.reject(new Error("Offline"));
          await write.catch(() => {});
        };
      } else if (op === "arrival") {
        client.setQueryData(key, feed(++version));
        visible = true;
      } else if (op === "clear") {
        client.removeQueries({ queryKey: key });
        visible = false;
      } else {
        await fail!();
        fail = undefined;
        toggled = undefined;
      }
      return null;
    },
    observe() {
      const row = client.getQueryData<ReturnType<typeof feed>>(key)?.pages[0]?.items[0];
      return {
        pending: !!fail,
        visible,
        version,
        expected: toggled === version ? 0 : version,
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
    if (pending || visible) actions.push(choice<Action>({ op: pending ? "fail" : "toggle" }, 3));
    return actions;
  },
  act(w, action) {
    w.hosts.inbox.send(action);
  },
  check(w) {
    const { visible, version, expected, count, unread } = w.snapshots.inbox;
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
